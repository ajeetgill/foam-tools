#!/usr/bin/env node
// git-hook: the commit gate, run by git itself through the hooks install-git-hooks writes, so every commit is
// checked however it is made: by hand, from a script, in any worktree, by an agent or not.
//   node scripts/git-hook.js before-commit | before-merge
// Runs check.js --staged and every pack's commit checks, logs one event, and exits 1 to block (the reason on stderr).
// A merge is checked only into the branches options.gatedMergeBranches names (default main and master).
'use strict';
const { execFileSync } = require('node:child_process');
const { loadConfig } = require('../lib/config.js');
const { runChecks, isError } = require('../lib/rules.js');
const { logEvent } = require('../lib/events.js');

// A line added with "lint-ok" is an override: logged so a review can judge it.
function overrides(root) {
  const diff = execFileSync('git', [ 'diff', '--cached', '-U0', '--no-color' ], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  return diff.split('\n').filter((l) => /^\+.*lint-ok:/.test(l) && ! l.startsWith('+++'))
    .map((l) => /lint-ok:\s*([a-z][a-z0-9-]*)/.exec(l)).filter(Boolean).map((m) => `: lint-ok-${m[1]}: `);
}

function main(step) {
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim();
  const root = git('rev-parse', '--show-toplevel');
  let config;
  try { config = loadConfig(root); }
  catch (x) {
    console.error('Commit blocked: agent-checks could not load its config: ' + x.message);
    logEvent(root, { hook: step, result: 'blocked', detail: 'config: ' + x.message, rules: {} });
    return 1;
  }
  if ( step === 'before-merge' && ! ( config.options.gatedMergeBranches || [ 'main', 'master' ] ).includes(git('branch', '--show-current')) ) return 0;

  const { findings } = runChecks({ root, range: { staged: true }, config });
  const checks = config.commitChecks.map((c) => ( { id: c.id, ...c.run({ root, config }) } ));
  const failed = checks.filter((c) => ! c.ok);
  const notes = checks.filter((c) => c.ok && c.text).map((c) => c.text);
  const oks = overrides(root);
  if ( findings.some(isError) || failed.length ) {
    console.error([ 'Commit blocked by agent-checks. Fix these, or add \'// lint-ok: <rule> <why>\' on a line that is right:',
      ...findings, ...failed.map((c) => c.text || c.id + ' failed') ].join('\n'));
    logEvent(root, { hook: step, result: 'blocked', detail: [ ...findings, ...failed.map((c) => c.text), ...oks ].join('\n') });
    return 1;
  }
  notes.forEach((n) => console.error(n));
  logEvent(root, { hook: step, result: 'pass', detail: [ ...findings, ...oks, ...notes ].join('\n') });
  return 0;
}

if ( require.main === module ) process.exitCode = main(process.argv[2] || 'before-commit');
module.exports = { main };
