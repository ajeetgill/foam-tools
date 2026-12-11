// lib/events.js and scripts/log-review.js: the event fields, rule counts from the detail, no test noise in a
// real log, the session marker, and one review event per review round.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { logEvent, appendEvent, eventsFile } = require('../lib/events.js');
const { repo, PLUGIN } = require('./support.js');

const events = (dir) => fs.readFileSync(path.join(dir, '.git/harness/events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);

test('an event has the fields of the log, counts rule names with digits and warnings, and keeps a long detail', (t) => {
  const r = repo(t);
  r.commit({ 'a.md': 'a\n' });
  const detail = 'x.js:3: rule-2: a line\n' + 'y'.repeat(5000) + '\nz.js:9: rule-2: another\nq.js: soft (warning): w\n: lint-ok-rule-2: \n';
  assert.ok(logEvent(r.dir, { hook: 'before-commit', result: 'blocked', detail, session: 's-abc' }));
  const [ e ] = events(r.dir);
  assert.deepStrictEqual(Object.keys(e), [ 'ts', 'hook', 'result', 'worktree', 'branch', 'head', 'session', 'rules', 'detail' ]);
  assert.match(e.ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.deepStrictEqual(e.rules, { 'rule-2': 2, 'soft-warning': 1, 'lint-ok-rule-2': 1 });
  assert.strictEqual(e.worktree, path.basename(r.dir));
  assert.strictEqual(e.branch, 'main');
  assert.match(e.head, /^[0-9a-f]{7,}$/);
  assert.ok(e.detail.includes('another') && e.detail.length > 5000);
});

test('a later event with no session names the session last seen in that worktree', (t) => {
  const r = repo(t);
  logEvent(r.dir, { hook: 'before-stop', result: 'pass', detail: '', session: 's-1' });
  const cwd = process.cwd();
  try { process.chdir(r.dir); appendEvent({ hook: 'run-tests', result: 'pass', detail: 'x' }); } finally { process.chdir(cwd); }
  assert.strictEqual(events(r.dir).find((e) => e.hook === 'run-tests').session, 's-1');
});

test('a test process never writes to a log outside a throwaway repo', () => {
  const real = path.resolve(__dirname, '../../..');
  const common = execFileSync('git', [ 'rev-parse', '--path-format=absolute', '--git-common-dir' ], { cwd: real, encoding: 'utf8' }).trim();
  assert.ok(process.env.NODE_TEST_CONTEXT, 'this test runs under node --test');
  assert.strictEqual(eventsFile(common), null);
  const file = path.join(common, 'harness', 'events.jsonl');
  const size = () => fs.existsSync(file) ? fs.statSync(file).size : 0;
  const before = size();
  assert.strictEqual(logEvent(real, { hook: 'before-commit', result: 'pass', detail: 'noise' }), false);
  assert.strictEqual(size(), before);
});

test('HARNESS_EVENTS_FILE names the file the event goes to', (t) => {
  const r = repo(t), file = path.join(r.dir, 'mine.jsonl');
  const x = spawnSync('node', [ '-e', `require(${JSON.stringify(path.join(PLUGIN, 'lib/events.js'))}).logEvent(${JSON.stringify(r.dir)}, { hook: 'h', result: 'pass', detail: '' })` ],
    { encoding: 'utf8', env: { ...process.env, HARNESS_EVENTS_FILE: file } });
  assert.strictEqual(x.status, 0, x.stderr);
  assert.strictEqual(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1);
  assert.ok(! fs.existsSync(path.join(r.dir, '.git/harness/events.jsonl')));
});

test('log-review writes one review event per round and refuses a bad round', (t) => {
  const r = repo(t);
  const run = (...a) => r.script('scripts/log-review.js', a, { env: { CLAUDE_SESSION_ID: 'sess-1' } });
  assert.strictEqual(run('--plan', 'p1', '--task', '3', '--round', '1', '--findings', '2', '--reviewer', 'a-reviewer').code, 0);
  assert.strictEqual(run('--plan', 'p1', '--task', '3', '--round', '2', '--findings', '0').code, 0);
  assert.strictEqual(run('--plan', 'p1', '--task', 'x', '--round', '2', '--findings', '0').code, 2);
  const rev = events(r.dir).filter((e) => e.hook === 'review');
  assert.deepStrictEqual(rev.map((e) => [ e.result, e.session ]), [ [ 'findings', 'sess-1' ], [ 'clean', 'sess-1' ] ]);
  assert.match(rev[0].detail, /plan=p1 task=3 round=1 findings=2 reviewer=a-reviewer/);
});
