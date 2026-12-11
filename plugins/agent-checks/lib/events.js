// The event log: one JSON line per check, in one file for every worktree of a repo, so the scorecard can measure
// a stretch of work across sessions.
//   <git common dir>/harness/events.jsonl
//   { ts, hook, result, worktree, branch, head, session, rules, detail }
// HARNESS_EVENTS_FILE names another file (a test's own). A process started by `node --test` writes only inside a
// throwaway repo under the temp folder, so a test never adds noise to a real log.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const gitIn = (cwd) => (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim();
const real = (p) => { try { return fs.realpathSync(p); } catch (x) { return p; } };

/** The events file to append to, or null when this process must not write one. */
function eventsFile(common) {
  if ( process.env.HARNESS_EVENTS_FILE ) return process.env.HARNESS_EVENTS_FILE;
  if ( process.env.NODE_TEST_CONTEXT && ! real(common).startsWith(real(os.tmpdir())) ) return null;
  return path.join(common, 'harness', 'events.jsonl');
}

/** The session id last seen in this worktree (written by logEvent), or ''. */
function sessionHere(common, worktree) {
  if ( process.env.CLAUDE_SESSION_ID ) return process.env.CLAUDE_SESSION_ID;
  try { return fs.readFileSync(path.join(common, 'harness', 'session-of-' + worktree), 'utf8').trim(); } catch (x) { return ''; }
}

/**
 * Rule counts from a detail text: every `: <rule>: ` and `: <rule> (warning): ` in it. A warning counts as
 * `<rule>-warning`; an override is written into the detail as `: lint-ok-<rule>: `.
 */
function rulesIn(detail) {
  const rules = {};
  for ( const m of String(detail).matchAll(/: ([a-z][a-z0-9-]+)( \(warning\))?: /g) ) {
    const k = m[1] + ( m[2] ? '-warning' : '' );
    rules[k] = ( rules[k] || 0 ) + 1;
  }
  return rules;
}

/**
 * Append one event for the repo at root. fields: { hook, result, detail, session?, rules?, ...extra }.
 * Rules default to the counts in the detail. A session given here is remembered for later events with none.
 * Returns true when written; never throws.
 */
function logEvent(root, fields) {
  try {
    const git = gitIn(root);
    const common = git('rev-parse', '--path-format=absolute', '--git-common-dir');
    const file = eventsFile(common);
    if ( ! file ) return false;
    let branch = '', head = '', top = root;
    try { top = git('rev-parse', '--show-toplevel'); branch = git('branch', '--show-current'); head = git('rev-parse', '--short', 'HEAD'); } catch (x) { /* a fresh repo has no HEAD */ }
    const worktree = path.basename(top);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const { session, rules, ...rest } = fields;
    if ( session ) fs.writeFileSync(path.join(path.dirname(file), 'session-of-' + worktree), session);
    const event = { ts: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), hook: '', result: '', worktree, branch, head,
      session: session || sessionHere(common, worktree), rules: rules || rulesIn(rest.detail || ''), detail: '', ...rest };
    event.detail = String(event.detail).slice(0, 50000);
    fs.appendFileSync(file, JSON.stringify(event) + '\n');
    return true;
  } catch (x) { return false; }
}

/** Append one event for the repo the process is in, with the rules given (none by default). */
function appendEvent(fields) {
  return logEvent(process.cwd(), { rules: {}, ...fields });
}

/**
 * How many run-tests events in a row, newest last, are red for these same names in this worktree.
 * The newest event must already be written. 0 when the log is not readable.
 */
function redStreak(detailHead) {
  try {
    const git = gitIn(process.cwd());
    const file = eventsFile(git('rev-parse', '--path-format=absolute', '--git-common-dir'));
    if ( ! file || ! fs.existsSync(file) ) return 0;
    const worktree = path.basename(git('rev-parse', '--show-toplevel'));
    const mine = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch (x) { return null; } })
      .filter((e) => e && e.hook === 'run-tests' && e.worktree === worktree && String(e.detail).split('\n')[0] === detailHead);
    let n = 0;
    for ( let i = mine.length - 1 ; i >= 0 && mine[i].result === 'blocked' ; i-- ) n++;
    return n;
  } catch (x) { return 0; }
}

module.exports = { eventsFile, sessionHere, rulesIn, logEvent, appendEvent, redStreak };
