#!/usr/bin/env node
// scorecard: what the checks did over a stretch of work, from the shared event log.
//   node scripts/scorecard.js [--since 2026-01-05] [--waits <dir>] [--json]
// Counts only what the log can say: commits checked and blocked, which rules fired, overrides (lines added with
// lint-ok), test runs checked and blocked and why, review rounds per task. Whether a firing was a real catch or a
// false alarm is for the review to judge (the harness-rounds skill), not for this script.
//   --waits <dir>   <dir>/waits.jsonl, one { at, answer } row each time the agent waited on a person
// A pack may add a source with `scoreSources: [{ id, label, read({ since, root }) -> text }]`.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadConfig } = require('../lib/config.js');

const args = process.argv.slice(2);
const opt = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : '';
const since = opt('--since');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim();
const root = git('rev-parse', '--show-toplevel');
const file = path.join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'harness', 'events.jsonl');

const events = ( fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '' )
  .split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch (x) { return null; } })
  .filter((e) => e && e.ts >= since);

// test-log findings have no rule id: name them by their text
const TEST_REASONS = [
  [ 'not-run', /Test not run/ ],
  [ 'no-header', /no header for/ ],
  [ 'failed', /FAILED: \d+/ ],
  [ 'stalled', /made no progress|run stalled/ ],
  [ 'skipped', /was skipped/ ],
  [ 'class-failed', /failed to build/ ],
  [ 'no-report', /no TEST REPORT/ ],
  [ 'nothing-ran', /PASSED: 0/ ]
];
const STALLED = TEST_REASONS.find(([ k ]) => k === 'stalled')[1];

const card = { since: since || 'start', events: events.length, commits: { checked: 0, blocked: 0 }, tests: { checked: 0, blocked: 0 },
  rules: {}, overrides: {}, testReasons: {}, worktrees: {}, sessions: new Set(), reviews: {}, queued: { runs: 0, seconds: 0 },
  stalls: { events: 0, repeats: 0, byWorktree: {} }, stops: { checked: 0, blocked: 0, warned: 0, rules: {} } };
const bump = (o, k, n = 1) => { o[k] = ( o[k] || 0 ) + n; };
const stallLogs = new Set();

function countCommit(e) {
  card.commits.checked++;
  if ( e.result === 'blocked' ) card.commits.blocked++;
  for ( const [ r, n ] of Object.entries(e.rules || {}) ) {
    if ( r.startsWith('lint-ok-') ) bump(card.overrides, r.slice(8), n);
    else if ( r.endsWith('-warning') ) bump(card.rules, r.slice(0, -8) + ' (warning, never blocks)', n);
    else bump(card.rules, r + ( e.result === 'blocked' ? ' (blocked)' : ' (shown)' ), n);
  }
}

// one event per review round: detail "plan=<p> task=<n> round=<r> findings=<k>" (scripts/log-review.js)
function countReview(e) {
  const d = Object.fromEntries(( e.detail || '' ).split(/\s+/).map((kv) => kv.split('=')).filter((kv) => kv.length === 2));
  const id = `${d.plan} task ${d.task}`;
  const t = card.reviews[id] ??= { rounds: 0, findings: 0, fixRounds: 0 };
  t.rounds++; t.findings += Number(d.findings) || 0;
  if ( Number(d.findings) > 0 ) t.fixRounds++;   // a round with findings is followed by a fix round
}

// one event per turn end: result block, warn or pass; detail "stop: <rule>[ <detail>]" (scripts/hook.js)
function countStop(e) {
  card.stops.checked++;
  if ( e.result === 'pass' ) return;
  if ( e.result === 'block' ) card.stops.blocked++; else card.stops.warned++;
  const rule = ( /^stop: (\S+)/.exec(e.detail || '') || [] )[1] || '?';
  bump(card.stops.rules, rule + ( e.result === 'block' ? ' (blocked)' : ' (warning, never blocks)' ));
}

function countTestRun(e) {
  card.tests.checked++;
  if ( e.queueSeconds > 0 ) { card.queued.runs++; card.queued.seconds += e.queueSeconds; }
  if ( e.result !== 'blocked' ) return;
  card.tests.blocked++;
  for ( const [ k, re ] of TEST_REASONS ) if ( re.test(e.detail || '') ) bump(card.testReasons, k);
  if ( ! STALLED.test(e.detail || '') ) return;
  // a run that reads a log an earlier event already read counts as a repeat, not a new stall
  card.stalls.events++;
  const logs = [ ...new Set(( e.detail || '' ).match(/\S+\.log/g) || []) ];
  if ( logs.length && logs.every((l) => stallLogs.has(l)) ) card.stalls.repeats++;
  logs.forEach((l) => stallLogs.add(l));
  bump(card.stalls.byWorktree, e.worktree || '?');
}

for ( const e of events ) {
  bump(card.worktrees, e.worktree || '?');
  if ( e.session ) card.sessions.add(e.session);
  if ( e.hook === 'before-commit' ) countCommit(e);
  else if ( e.hook === 'review' ) countReview(e);
  else if ( e.hook === 'before-stop' ) countStop(e);
  else if ( e.hook === 'after-tests' || e.hook === 'run-tests' ) countTestRun(e);
}
card.sessions = card.sessions.size;

const tasks = Object.values(card.reviews);
card.accuracy = {
  tasksReviewed: tasks.length,
  fixRoundsPerTask: tasks.length ? Number(( tasks.reduce((n, t) => n + t.fixRounds, 0) / tasks.length ).toFixed(2)) : null,
  maxFixRounds: tasks.reduce((n, t) => Math.max(n, t.fixRounds), 0),
  findingsPerTask: tasks.length ? Number(( tasks.reduce((n, t) => n + t.findings, 0) / tasks.length ).toFixed(2)) : null
};
card.merges = mergesToMain(since);
card.waitTurns = waitTurns(opt('--waits'), since);
card.waitTurnsPerMerge = card.waitTurns !== null && card.merges ? Number(( card.waitTurns / card.merges ).toFixed(1)) : null;
card.sources = {};
const labels = {};
let sourceNote = '';
try {
  for ( const s of loadConfig(root).scoreSources ) { card.sources[s.id] = String(s.read({ since, root })); labels[s.id] = s.label || s.id; }
} catch (x) { sourceNote = 'pack sources not read: ' + x.message; }

/** Merge commits on the main line since the date, or null when git cannot say. */
function mergesToMain(from) {
  try {
    let ref = 'HEAD';
    try { git('rev-parse', '--verify', '--quiet', 'main'); ref = 'main'; } catch (x) { /* no main branch */ }
    const out = git('log', ref, '--first-parent', '--merges', '--format=%h', ...( from ? [ `--since=${from}` ] : [] ));
    return out.split('\n').filter(Boolean).length;
  } catch (x) { return null; }
}

/** Turns that waited on a person since the date; a copy of a row in a forked session counts once. null without --waits. */
function waitTurns(dir, from) {
  const f = dir && path.join(dir, 'waits.jsonl');
  if ( ! f || ! fs.existsSync(f) ) return null;
  const seen = new Set();
  for ( const l of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) ) {
    const w = JSON.parse(l);
    if ( w.at >= from ) seen.add(w.at + '|' + w.answer);
  }
  return seen.size;
}

if ( args.includes('--json') ) { console.log(JSON.stringify(card, null, 2)); process.exit(0); }
const list = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([ k, n ]) => `  ${k}: ${n}`).join('\n') || '  none';
const a = card.accuracy;
console.log(`agent-checks scorecard since ${card.since} (${file})
Sessions: ${card.sessions}. Worktrees:
${list(card.worktrees)}
Commits: ${card.commits.checked} checked, ${card.commits.blocked} blocked.
Rules that fired:
${list(card.rules)}
Overrides (lint-ok lines added):
${list(card.overrides)}
Turn ends: ${card.stops.checked} checked, ${card.stops.blocked} blocked, ${card.stops.warned} warned. Why:
${list(card.stops.rules)}
Test runs: ${card.tests.checked} checked, ${card.tests.blocked} blocked. Why:
${list(card.testReasons)}${card.stalls.events ? `
Stalled runs: ${card.stalls.events}, of which ${card.stalls.repeats} read a log an earlier stall already counted. By worktree: ${Object.entries(card.stalls.byWorktree).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([ k, n ]) => k + ' ' + n).join(', ')}.` : ''}${card.queued.runs ? `
Runs that waited in a test queue: ${card.queued.runs}, ${card.queued.seconds} s in all.` : ''}
Accuracy:
  Tasks with a review event: ${a.tasksReviewed}${a.tasksReviewed ? `; fix rounds per task ${a.fixRoundsPerTask} (most ${a.maxFixRounds}); findings per task ${a.findingsPerTask}` : ' (none yet: a review step calls scripts/log-review.js)'}
  Merges to main: ${card.merges === null ? 'unknown' : card.merges}. Turns that waited on a person: ${card.waitTurns === null ? 'not counted (pass --waits <dir>)' : card.waitTurns}${card.waitTurnsPerMerge === null ? '' : `, ${card.waitTurnsPerMerge} per merge`}${
  Object.keys(card.sources).map((id) => `\n  ${labels[id]}: ${card.sources[id]}`).join('')}${sourceNote ? '\n  ' + sourceNote : ''}`);
