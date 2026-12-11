// Shared by the tests: a throwaway git repo, and running a plugin script inside it.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..');
// the empty tree's id, asked of git rather than written out
const EMPTY_TREE = execFileSync('git', [ 'hash-object', '-t', 'tree', '/dev/null' ], { encoding: 'utf8' }).trim();

/** A temp git repo on branch main. `t` (a node:test context) removes it after the test. */
function repo(t, prefix = 'agent-checks-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  if ( t ) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'pipe' ] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('config', 'core.hooksPath', '/dev/null');
  const put = (files) => Object.entries(files).forEach(([ f, text ]) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  });
  const commit = (files, msg = 'x') => { put(files); git('add', '-A', '-f'); git('commit', '-q', '--allow-empty', '-m', msg); };
  const script = (rel, args, opts = {}) => {
    const r = spawnSync('node', [ path.join(PLUGIN, rel), ...args ], { cwd: dir, encoding: 'utf8', ...opts, env: { ...process.env, ...( opts.env || {} ) } });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const mv = (from, to) => { fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true }); git('mv', from, to); };
  return { dir, git, put, commit, script, mv };
}

/** Two commits, then check.js over the second one. */
function checkChange(t, before, after, config) {
  const r = repo(t);
  if ( config ) r.put({ '.claude/checks.config.js': config });
  r.commit(before);
  r.commit(after);
  return r.script('scripts/check.js', [ 'HEAD~1', 'HEAD' ]);
}

/** One commit, then check.js over all of it (from the empty tree). */
function checkAll(t, files, config) {
  const r = repo(t);
  if ( config ) r.put({ '.claude/checks.config.js': config });
  r.commit(files);
  return r.script('scripts/check.js', [ EMPTY_TREE, 'HEAD' ]);
}

const caught = (out, rule, file) => out.split('\n').some((l) => l.includes(file + ':') && l.includes(': ' + rule));
const lines = (n, first) => ( first ? [ first ] : [] ).concat(Array.from({ length: n - ( first ? 1 : 0 ) }, (_, i) => '// line ' + i)).join('\n') + '\n';
const ind = (n, t) => ' '.repeat(n) + t + '\n';

module.exports = { PLUGIN, EMPTY_TREE, repo, checkChange, checkAll, caught, lines, ind };
