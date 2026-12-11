// scripts/scorecard.js: what the checks did, from the shared event log.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { repo } = require('./support.js');

function card(t, lines, args = [], files = {}) {
  const r = repo(t);
  r.put(files);
  fs.mkdirSync(path.join(r.dir, '.git/harness'), { recursive: true });
  fs.writeFileSync(path.join(r.dir, '.git/harness/events.jsonl'), lines.map((l) => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n');
  return { r, run: (more = []) => r.script('scripts/scorecard.js', [ ...args, ...more ]) };
}

test('fix rounds per task come from review events; turns that waited on a person come from a waits file', (t) => {
  const rev = (task, round, findings) => ( { ts: '2026-01-05T10:00:00Z', hook: 'review', result: findings ? 'findings' : 'clean', worktree: 'w', rules: {}, detail: `plan=p task=${task} round=${round} findings=${findings} reviewer=-` } );
  const waits = [ { at: '2026-01-05T10:00:00Z', answer: 'a' }, { at: '2026-01-05T10:00:00Z', answer: 'a' }, { at: '2026-01-05T11:00:00Z', answer: 'b' } ];
  const { r, run } = card(t, [ rev(1, 1, 3), rev(1, 2, 1), rev(1, 3, 0), rev(2, 1, 0) ], [], { 'deep/waits.jsonl': waits.map((w) => JSON.stringify(w)).join('\n') + '\n' });
  const c = JSON.parse(run([ '--json', '--waits', path.join(r.dir, 'deep') ]).out);
  assert.deepStrictEqual([ c.accuracy.tasksReviewed, c.accuracy.fixRoundsPerTask, c.accuracy.maxFixRounds, c.accuracy.findingsPerTask ], [ 2, 1, 2, 2 ]);
  assert.strictEqual(c.waitTurns, 2, 'a copy of a wait in a forked session counts once');
});

test('a stall that reads an already counted log is a repeat', (t) => {
  const stall = (log) => ( { ts: '2026-01-05T10:00:00Z', hook: 'run-tests', result: 'blocked', worktree: 'wt-x', rules: {}, detail: `Client tests: A\n/b/${log}: client run stalled (another server on the test port?)` } );
  const c = JSON.parse(card(t, [ stall('client-1.log'), stall('client-1.log'), stall('client-2.log') ]).run([ '--json' ]).out);
  assert.deepStrictEqual([ c.stalls.events, c.stalls.repeats, c.stalls.byWorktree[ 'wt-x' ] ], [ 3, 1, 3 ]);
});

test('commits, rules, warnings and overrides are counted; --since drops older events; a bad line is skipped', (t) => {
  const commit = (ts, result, rules) => ( { ts, hook: 'before-commit', result, worktree: 'w', rules, detail: '' } );
  const { run } = card(t, [
    commit('2026-01-01T00:00:00Z', 'blocked', { old: 1 }),
    commit('2026-01-05T00:00:00Z', 'blocked', { 'file-size': 1, 'fixed-wait-server-warning': 2, 'lint-ok-file-size': 1 }),
    commit('2026-01-06T00:00:00Z', 'pass', {}),
    'not json'
  ], [ '--since', '2026-01-02' ]);
  const c = JSON.parse(run([ '--json' ]).out);
  assert.deepStrictEqual(c.commits, { checked: 2, blocked: 1 });
  assert.deepStrictEqual(c.rules, { 'file-size (blocked)': 1, 'fixed-wait-server (warning, never blocks)': 2 });
  assert.deepStrictEqual(c.overrides, { 'file-size': 1 });
  const text = run().out;
  assert.match(text, /Commits: 2 checked, 1 blocked\./);
});

test('turn ends are counted by rule, a warning apart from a block; stall and queue lines show only when there are some', (t) => {
  const stop = (result, detail) => ( { ts: '2026-01-05T10:00:00Z', hook: 'before-stop', result, worktree: 'w', session: 's', rules: {}, detail } );
  const { run } = card(t, [ stop('warn', 'stop: say-go'), stop('block', 'stop: merge-ask'), stop('pass', 'stop: none'), stop('warn', 'stop: say-go') ]);
  const c = JSON.parse(run([ '--json' ]).out);
  assert.deepStrictEqual(c.stops, { checked: 4, blocked: 1, warned: 2, rules: { 'say-go (warning, never blocks)': 2, 'merge-ask (blocked)': 1 } });
  const text = run().out;
  assert.match(text, /Turn ends: 4 checked, 1 blocked, 2 warned\. Why:\n {2}say-go \(warning, never blocks\): 2/);
  assert.doesNotMatch(text, /Stalled runs|test queue/);
});

test('a pack may add a score source; it is printed with its label', (t) => {
  const { run } = card(t, [], [], { '.claude/checks.config.js': "module.exports = { packs: [ { name: 'ours', scoreSources: [ { id: 'reopened', label: 'Issues reopened after done', read: ({ since }) => '2 (since ' + ( since || 'start' ) + ')' } ] } ] };\n" });
  assert.match(run().out, /Issues reopened after done: 2 \(since start\)/);
  assert.strictEqual(JSON.parse(run([ '--json' ]).out).sources.reopened, '2 (since start)');
});
