#!/usr/bin/env node
// check: runs the line rows and file rows of every configured pack over the lines a change adds.
//   node scripts/check.js                 HEAD against the working tree (staged and unstaged)
//   node scripts/check.js --staged        what the next commit holds
//   node scripts/check.js <base> [head]   between two revisions, or a revision against the working tree
// A line opts out with a comment naming the rule and a reason: `// lint-ok: <rule> <why>`.
// Exit 1 when a finding that is not a warning is printed, or when the config cannot be loaded.
'use strict';
const { execFileSync } = require('node:child_process');
const { loadConfig } = require('../lib/config.js');
const { runChecks, isError } = require('../lib/rules.js');

const PREFIX = '[agent-checks] ';

function rangeOf(args) {
  if ( args[0] === '--staged' ) return { staged: true };
  if ( args.length >= 2 ) return { base: args[0], head: args[1] };
  if ( args.length === 1 ) return { base: args[0] };
  return {};
}

/** { code, lines } for one run in the repo at root; never throws. */
function check(root, args) {
  let config;
  try { config = loadConfig(root); }
  catch (x) { return { code: 1, lines: [ PREFIX + 'config: ' + x.message ] }; }
  const { findings, added } = runChecks({ root, range: rangeOf(args), config });
  return {
    code: findings.some(isError) ? 1 : 0,
    findings,
    lines: [ ...findings.map((f) => PREFIX + f), `${PREFIX}${added} added lines checked, ${findings.length} findings` ]
  };
}

module.exports = { check, rangeOf };

if ( require.main === module ) {
  const root = execFileSync('git', [ 'rev-parse', '--show-toplevel' ], { encoding: 'utf8' }).trim();
  const r = check(root, process.argv.slice(2));
  r.lines.forEach((l) => console.log(l));
  process.exitCode = r.code;
}
