#!/usr/bin/env node
// install-git-hooks: points git at two small hooks that run this plugin's commit checks.
//   node scripts/install-git-hooks.js           shows what it would change; changes nothing
//   node scripts/install-git-hooks.js --write   writes the hooks and sets core.hooksPath
// The hooks live in <git common dir>/agent-checks/hooks/, and core.hooksPath is shared config, so every worktree
// of the repo is checked. Each hook finds the plugin through <git common dir>/agent-checks/plugin-root, which the
// plugin's session start rewrites; with the plugin gone, the commit stops and says how to turn the checks off.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { PLUGIN_ROOT } = require('../lib/config.js');

const HOOKS = { 'pre-commit': 'before-commit', 'pre-merge-commit': 'before-merge' };

const hookText = (step) => `#!/bin/sh
# Written by agent-checks (/agent-checks:install-git-hooks). Runs its commit checks.
common=$(git rev-parse --path-format=absolute --git-common-dir) || exit 1
plugin=$(cat "$common/agent-checks/plugin-root" 2>/dev/null)
if [ -z "$plugin" ] || [ ! -f "$plugin/scripts/git-hook.js" ]; then
  echo "agent-checks is not installed: install it, or run \\\`git config --unset core.hooksPath\\\` to turn the checks off" >&2
  exit 1
fi
exec node "$plugin/scripts/git-hook.js" ${step}
`;

function main(argv) {
  const git = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); } catch (x) { return ''; } };
  const common = git('rev-parse', '--path-format=absolute', '--git-common-dir');
  if ( ! common ) { console.error('Not in a git repo.'); return 1; }
  const dir = path.join(common, 'agent-checks', 'hooks');
  const now = git('config', 'core.hooksPath');
  const local = path.join(common, 'hooks');
  const skipped = fs.existsSync(local) ? fs.readdirSync(local).filter((f) => ! f.endsWith('.sample')) : [];
  if ( ! argv.includes('--write') ) {
    console.log(`core.hooksPath is now: ${now || '(not set: git runs ' + local + ')'}`);
    console.log(`It will be set to: ${dir}`);
    for ( const [ name, step ] of Object.entries(HOOKS) ) console.log(`\n--- ${path.join(dir, name)} ---\n${hookText(step)}`);
    if ( skipped.length ) console.log(`These hooks in ${local} will stop running: ${skipped.join(', ')}`);
    if ( now ) console.log(`The hooks in ${now} will stop running.`);
    console.log('\nTo undo later: git config --unset core.hooksPath');
    return 0;
  }
  fs.mkdirSync(dir, { recursive: true });
  for ( const [ name, step ] of Object.entries(HOOKS) ) {
    fs.writeFileSync(path.join(dir, name), hookText(step));
    fs.chmodSync(path.join(dir, name), 0o755);
  }
  // so the hooks work before the next session start writes it
  fs.writeFileSync(path.join(common, 'agent-checks', 'plugin-root'), ( process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT ) + '\n');
  execFileSync('git', [ 'config', 'core.hooksPath', dir ]);
  console.log(`core.hooksPath = ${dir} (was ${now || 'not set'}). Every commit and every merge into the main branch is checked.`);
  return 0;
}

if ( require.main === module ) process.exitCode = main(process.argv.slice(2));
module.exports = { hookText, HOOKS };
