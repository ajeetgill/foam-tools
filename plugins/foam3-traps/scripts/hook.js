#!/usr/bin/env node
// hook: foam3-traps' Claude Code hooks.
//   SessionStart  writes this plugin's folder where agent-checks looks for other plugins
//                 (<git common dir>/agent-checks/roots/foam3-traps), so agent-checks finds the foam3 pack; the pack's
//                 rows and hints then run from agent-checks' own hooks. Rewritten each session, so a plugin update
//                 moves it. The first session in a repo whose foam3 ships skills not yet linked here also gets a
//                 one-time note naming /foam3-traps:link-foam3-skills. Never blocks.
//   PostToolUse   after a foam3 test run (build.sh with a test list), the test gate reads its log: a run that only
//                 looks green (a test failed, did not run or was skipped, whatever the exit code) is told to the
//                 agent (exit 2). Logs one after-tests event per run it judges.
// Outside a git repo it does nothing.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const os = require('node:os');
const { plan } = require('./link-foam3-skills.js');
const repo = require('../lib/repo.js');
const testGate = require('../lib/testGate.js');

const PLUGIN_ROOT = path.join(__dirname, '..');

const NOTE = 'foam3-traps: the foam3 rules are on. This repo\'s foam3 ships Claude Code skills; to load them here, run /foam3-traps:link-foam3-skills.';

function sessionStart(cwd) {
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim();
  let common, root;
  try { common = git('rev-parse', '--path-format=absolute', '--git-common-dir'); root = git('rev-parse', '--show-toplevel'); }
  catch (x) { return null; }
  const dir = path.join(common, 'agent-checks', 'roots');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'foam3-traps'), ( process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT ) + '\n');
  const marker = path.join(common, 'agent-checks', 'noted-foam3-traps');
  if ( fs.existsSync(marker) || ! plan(root).link.length ) return null;
  fs.writeFileSync(marker, new Date().toISOString() + '\n');
  return { systemMessage: NOTE, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: NOTE } };
}

// A print shorter than this lost its headers to a tail: only the report is judged, not which tests ran.
const SHORT_PRINT = 60;

/** The test gate's verdict on a finished test run: null (not a run, or nothing to judge), or { ok, text }. */
function afterTests(input) {
  const { command = '', run_in_background: background } = input.tool_input || {};
  if ( background === true || ! /tests:/.test(command) ) return null;
  const cwd = input.cwd || process.cwd();
  let root;
  try { root = execFileSync('git', [ 'rev-parse', '--show-toplevel' ], { cwd, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
  catch (x) { return null; }
  if ( ! repo.foam3Dir(root, repo.configOf(root).options) ) return null;
  const run = testGate.testRun(command);
  if ( ! run ) return null;
  let file = run.log && path.resolve(cwd, run.log), names = run.names.split(',').filter(Boolean), temp = null;
  if ( ! file || ! fs.existsSync(file) ) {
    const out = input.tool_response || {};
    const text = ( out.stdout || '' ) + '\n' + ( out.stderr || '' );
    if ( ! /TEST REPORT/.test(text) ) return null;
    if ( text.split('\n').filter((l) => l.trim()).length < SHORT_PRINT ) names = [];
    temp = file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'after-tests-')), 'run.log');
    fs.writeFileSync(file, text);
  }
  try {
    const { findings } = testGate.log(file, names, root);
    const detail = findings.length ? findings.join('\n') : names.join(',');
    repo.logEvent(root, { hook: 'after-tests', result: findings.length ? 'blocked' : 'pass', detail, session: input.session_id, rules: {} });
    return { ok: ! findings.length, text: [ 'This test run is not green, whatever the exit code said:', ...findings.map((f) => '[testGate] ' + f) ].join('\n') };
  } finally { if ( temp ) fs.rmSync(path.dirname(temp), { recursive: true, force: true }); }
}

if ( require.main === module ) {
  let raw = '';
  process.stdin.on('data', (d) => raw += d).on('end', () => {
    let input = {};
    try { input = JSON.parse(raw); } catch (x) { /* no input: use the working folder */ }
    let out = null, verdict = null;
    try {
      if ( process.argv[2] === 'SessionStart' ) out = sessionStart(input.cwd || process.cwd());
      if ( process.argv[2] === 'PostToolUse' ) verdict = afterTests(input);
    } catch (x) { /* a hook that breaks must not stop the session */ }
    if ( out ) process.stdout.write(JSON.stringify(out) + '\n');
    if ( verdict && ! verdict.ok ) { process.stderr.write(verdict.text + '\n'); process.exitCode = 2; }
  });
}
