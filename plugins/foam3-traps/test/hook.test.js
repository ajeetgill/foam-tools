// foam3-traps' own hook: at session start it writes its folder where agent-checks looks for other plugins, so an
// installed foam3-traps has its pack found by name, and is on by default in a repo with no config.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { repo, PLUGIN } = require('./support.js');

const hookJson = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
const run = (cwd, env = {}) => spawnSync('node', [ path.join(PLUGIN, 'scripts', 'hook.js'), 'SessionStart' ], { cwd, input: JSON.stringify({ cwd }), encoding: 'utf8', env: { ...process.env, ...env } });

test('the plugin has a SessionStart hook and the check after a test run; the hints run from agent-checks\' PreToolUse hook', () => {
  assert.deepStrictEqual(Object.keys(hookJson.hooks), [ 'SessionStart', 'PostToolUse' ]);
});

test('SessionStart writes the plugin folder for agent-checks, and the pack then loads by default and by name', (t) => {
  const r = repo(t);
  r.commit({ 'foam3/src/foam/a.js': '//\n' });
  // an installed copy: a folder that is not beside agent-checks
  const installed = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'installed-foam3-traps-')));
  t.after(() => fs.rmSync(installed, { recursive: true, force: true }));
  fs.cpSync(path.join(PLUGIN, 'packs'), path.join(installed, 'packs'), { recursive: true });
  fs.cpSync(path.join(PLUGIN, 'lib'), path.join(installed, 'lib'), { recursive: true });
  const x = run(r.dir, { CLAUDE_PLUGIN_ROOT: installed });
  assert.strictEqual(x.status, 0, x.stderr);
  assert.strictEqual(x.stdout, '');
  assert.strictEqual(fs.readFileSync(path.join(r.dir, '.git', 'agent-checks', 'roots', 'foam3-traps'), 'utf8').trim(), installed);
  const { loadConfig } = require('../../agent-checks/lib/config.js');
  const byDefault = loadConfig(r.dir);
  assert.deepStrictEqual(byDefault.packs.map((p) => p.name), [ 'generic', 'foam3' ]);
  assert.ok(byDefault.commitChecks.some((c) => c.id === 'class-lint'));
  r.put({ '.claude/checks.config.js': "module.exports = { packs: [ 'foam3-traps/foam3' ] };\n" });
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'foam3' ]);
});

// A repo with both plugins on by default (foam3-traps' session start has run) and the git hooks installed.
function bothInstalled(t, files) {
  const r = repo(t);
  r.commit(files, 'start');
  assert.strictEqual(run(r.dir).status, 0);
  const x = r.script('scripts/install-git-hooks.js', [ '--write' ]);
  assert.strictEqual(x.code, 0, x.err + x.out);
  return r;
}
const commitApp = (r) => {
  r.put({ 'src/app.js': "const title = i18n('user.delete.title');\n" });
  r.git('add', 'src/app.js');
  return spawnSync('git', [ 'commit', '-m', 'app' ], { cwd: r.dir, encoding: 'utf8' });
};

test('the foam3 pack loads only in a foam3 app: a plain repo commits a foam3-only trap, and no foam3 line prints', (t) => {
  const plain = bothInstalled(t, { 'README.md': 'x\n' });
  const x = commitApp(plain);
  assert.strictEqual(x.status, 0, x.stderr);
  assert.doesNotMatch(x.stderr, /class lint skipped|delete-permission/);
  const { loadConfig } = require('../../agent-checks/lib/config.js');
  assert.deepStrictEqual(loadConfig(plain.dir).packs.map((p) => p.name), [ 'generic' ]);
  const app = bothInstalled(t, { 'README.md': 'x\n', 'foam3/src/foam/a.js': '//\n' });
  const y = commitApp(app);
  assert.notStrictEqual(y.status, 0, y.stderr);
  assert.match(y.stderr, /delete-permission/);
});

test('the foam3 pack follows the configured foam3 folder', (t) => {
  const r = repo(t);
  r.commit({ '.claude/checks.config.js': "module.exports = { options: { foam3Dir: 'vendor/foam' } };\n", 'vendor/foam/src/foam/a.js': '//\n' });
  assert.strictEqual(run(r.dir).status, 0);
  const { loadConfig } = require('../../agent-checks/lib/config.js');
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'generic', 'foam3' ]);
});

test('the first session in a repo whose foam3 has skills to link gets a one-time note naming the link command', (t) => {
  const r = repo(t);
  r.commit({ 'foam3/.claude/skills/foam-view-builder/SKILL.md': '# v\n', 'foam3/src/foam/a.js': '//\n' });
  const first = run(r.dir);
  assert.strictEqual(first.status, 0, first.stderr);
  assert.match(JSON.parse(first.stdout).systemMessage, /\/foam3-traps:link-foam3-skills/);
  assert.strictEqual(run(r.dir).stdout, '', 'once only');
});

test('outside a git repo it is quiet', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-git-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const x = run(dir);
  assert.strictEqual(x.status, 0);
  assert.strictEqual(x.stdout, '');
});

test('link-foam3-skills shows what it would link, changes nothing, then links on --write and leaves what is there', (t) => {
  const r = repo(t);
  r.commit({ 'foam3/.claude/skills/foam-view-builder/SKILL.md': '# v\n', 'foam3/.claude/skills/foam-test-builder/SKILL.md': '# t\n',
    'foam3/.claude/skills/README.md': 'x\n', 'foam3/src/foam/a.js': '//\n', '.claude/skills/foam-test-builder/SKILL.md': '# ours\n' });
  const link = (args) => spawnSync('node', [ path.join(PLUGIN, 'scripts', 'link-foam3-skills.js'), ...args ], { cwd: r.dir, encoding: 'utf8' });
  const dry = link([]);
  assert.match(dry.stdout, /link {2}\.claude\/skills\/foam-view-builder -> \.\.\/\.\.\/foam3\/\.claude\/skills\/foam-view-builder/);
  assert.match(dry.stdout, /leave \.claude\/skills\/foam-test-builder \(already there\)/);
  assert.ok(! fs.existsSync(path.join(r.dir, '.claude/skills/foam-view-builder')), 'nothing changed');
  assert.match(link([ '--write' ]).stdout, /Linked 1 skills/);
  assert.strictEqual(fs.readFileSync(path.join(r.dir, '.claude/skills/foam-view-builder/SKILL.md'), 'utf8'), '# v\n');
  assert.strictEqual(fs.readFileSync(path.join(r.dir, '.claude/skills/foam-test-builder/SKILL.md'), 'utf8'), '# ours\n');
});
