#!/usr/bin/env node
// log-review: one `review` event per review round, so the scorecard can count fix rounds per task.
//   node scripts/log-review.js --plan <plan> --task <n> --round <n> --findings <count> [--reviewer <name>]
// The review step calls it once per round (1 = the first review of the task, 2 = after the first fixes, ...).
// 0 findings is the result "clean"; anything else is "findings".
'use strict';
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { logEvent, sessionHere } = require('../lib/events.js');

function arg(name, argv) {
  const i = argv.indexOf('--' + name);
  return i < 0 ? '' : argv[i + 1] || '';
}

function main(argv = process.argv.slice(2)) {
  const [ plan, task, round, findings ] = [ 'plan', 'task', 'round', 'findings' ].map((n) => arg(n, argv));
  if ( ! plan || ! /^\d+$/.test(task) || ! /^\d+$/.test(round) || ! /^\d+$/.test(findings) ) {
    console.error('usage: log-review.js --plan <plan> --task <n> --round <n> --findings <count> [--reviewer <name>]');
    return 2;
  }
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim();
  const root = git('rev-parse', '--show-toplevel'), common = git('rev-parse', '--path-format=absolute', '--git-common-dir');
  const detail = `plan=${plan} task=${task} round=${round} findings=${findings} reviewer=${arg('reviewer', argv) || '-'}`;
  const ok = logEvent(root, { hook: 'review', result: Number(findings) ? 'findings' : 'clean', detail, session: sessionHere(common, path.basename(root)), rules: {} });
  if ( ok ) console.log('logged: ' + detail);
  return ok ? 0 : 1;
}

if ( require.main === module ) process.exitCode = main();
module.exports = { main };
