// The commit gate, run by git itself: install-git-hooks writes two hook files into the git common dir and points
// core.hooksPath there; each hook finds the plugin through plugin-root. Whatever makes the commit (by hand, a
// script, a pathspec), the hook sees what the commit holds.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { repo, PLUGIN } = require('./support.js');

const code = (n) => Array.from({ length: n }, (_, i) => 'var a' + i + ' = ' + i + ';\n').join('');
const git = (r, ...a) => { const x = spawnSync('git', a, { cwd: r.dir, encoding: 'utf8' }); return { code: x.status, err: x.stderr, out: x.stdout }; };
const LIMITS = "options: { fileSize: { code: 20 } }";

function gated(t, config = `module.exports = { ${LIMITS} };\n`) {
  const r = repo(t, 'git-hook-');
  r.commit({ '.claude/checks.config.js': config, 'src/big.js': code(10), 'src/small.js': code(3) }, 'start');
  const x = r.script('scripts/install-git-hooks.js', [ '--write' ]);
  assert.strictEqual(x.code, 0, x.err + x.out);
  return r;
}
const events = (r) => fs.readFileSync(path.join(r.dir, '.git/harness/events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);

test('without --write, install only shows: the current setting, the two files and where they go', (t) => {
  const r = repo(t);
  r.git('config', 'core.hooksPath', 'old/hooks');
  fs.mkdirSync(path.join(r.dir, '.git/hooks'), { recursive: true });
  fs.writeFileSync(path.join(r.dir, '.git/hooks/pre-push'), '#!/bin/sh\n');
  const x = r.script('scripts/install-git-hooks.js', []);
  assert.strictEqual(x.code, 0, x.err);
  assert.match(x.out, /core\.hooksPath is now: old\/hooks/);
  assert.match(x.out, /agent-checks\/hooks\/pre-commit/);
  assert.match(x.out, /pre-merge-commit/);
  assert.match(x.out, /pre-push/, 'names a hook in .git/hooks that will stop running');
  assert.strictEqual(r.git('config', 'core.hooksPath').trim(), 'old/hooks', 'nothing changed');
  assert.ok(! fs.existsSync(path.join(r.dir, '.git/agent-checks/hooks')));
});

test('a commit that grows a file past the limit is blocked by git itself, and the event is logged', (t) => {
  const r = gated(t);
  r.put({ 'src/big.js': code(30) });
  r.git('add', 'src/big.js');
  const x = git(r, 'commit', '-m', 'x');
  assert.notStrictEqual(x.code, 0, x.err);
  assert.match(x.err, /Commit blocked by agent-checks/);
  assert.match(x.err, /file-size/);
  const e = events(r).pop();
  assert.deepStrictEqual([ e.hook, e.result, e.rules[ 'file-size' ] ], [ 'before-commit', 'blocked', 1 ]);
});

test('a pathspec commit is checked as the file is on disk; a staged file left out of it is not checked', (t) => {
  const r = gated(t);
  r.put({ 'src/big.js': code(30) });
  assert.notStrictEqual(git(r, 'commit', '-m', 'x', 'src/big.js').code, 0);
  r.git('add', 'src/big.js');
  r.put({ 'src/small.js': code(4) });
  const ok = git(r, 'commit', '-m', 'x', '--only', 'src/small.js');
  assert.strictEqual(ok.code, 0, ok.err);
});

test('a clean commit passes and logs a pass with its lint-ok lines', (t) => {
  const r = gated(t);
  r.put({ 'src/small.js': code(3) + '// fine // lint-ok: file-size a reason\n' });
  r.git('add', 'src/small.js');
  const x = git(r, 'commit', '-m', 'x');
  assert.strictEqual(x.code, 0, x.err);
  const e = events(r).pop();
  assert.deepStrictEqual([ e.result, e.rules[ 'lint-ok-file-size' ] ], [ 'pass', 1 ]);
});

test('a merge into main is checked; a merge into another branch is not', (t) => {
  const r = gated(t);
  r.git('checkout', '-q', '-b', 'side');
  r.put({ 'src/big.js': code(30) });
  r.git('-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-a', '-m', 'planted with the hooks off');
  r.git('checkout', '-q', 'main');
  r.put({ 'src/small.js': code(4) });
  r.git('commit', '-q', '-a', '-m', 'main moves');
  const bad = git(r, 'merge', '--no-ff', '-m', 'merge', 'side');
  assert.notStrictEqual(bad.code, 0, bad.out + bad.err);
  assert.match(bad.err, /file-size/);
  git(r, 'merge', '--abort');
  r.git('checkout', '-q', '-b', 'other');
  const ok = git(r, 'merge', '--no-ff', '-m', 'merge', 'side');
  assert.strictEqual(ok.code, 0, ok.err);
});

test('a missing plugin-root stops the commit with the install message', (t) => {
  const r = gated(t);
  fs.rmSync(path.join(r.dir, '.git/agent-checks/plugin-root'));
  r.put({ 'src/small.js': code(4) }); r.git('add', 'src/small.js');
  const x = git(r, 'commit', '-m', 'x');
  assert.strictEqual(x.code, 1);
  assert.match(x.err, /agent-checks is not installed: install it, or run `git config --unset core.hooksPath` to turn the checks off/);
});

test('a plugin-root that names a deleted folder (an old plugin version) stops the commit the same way', (t) => {
  const r = gated(t);
  const gone = fs.mkdtempSync(path.join(os.tmpdir(), 'old-plugin-'));
  fs.rmSync(gone, { recursive: true, force: true });
  fs.writeFileSync(path.join(r.dir, '.git/agent-checks/plugin-root'), gone + '\n');
  r.put({ 'src/small.js': code(4) }); r.git('add', 'src/small.js');
  const x = git(r, 'commit', '-m', 'x');
  assert.strictEqual(x.code, 1);
  assert.match(x.err, /agent-checks is not installed/);
});

test('a broken config stops the commit and names the problem', (t) => {
  const r = gated(t);
  r.put({ '.claude/checks.config.js': "module.exports = { packs: [ './gone.js' ] };\n" });
  r.git('add', '.claude/checks.config.js');
  const x = git(r, 'commit', '-m', 'x');
  assert.strictEqual(x.code, 1);
  assert.match(x.err, /gone\.js/);
});

test('a pack commit check blocks with its text, or passes and prints its note', (t) => {
  const cfg = (ok) => `module.exports = { ${LIMITS}, packs: [ 'agent-checks/generic', { name: 'ours', commitChecks: [
    { id: 'always', run: () => ( { ok: ${ok}, text: 'the check says ${ok ? 'skipped here' : 'no'}' } ) } ] } ] };\n`;
  const bad = gated(t, cfg(false));
  bad.put({ 'src/small.js': code(4) }); bad.git('add', 'src/small.js');
  const x = git(bad, 'commit', '-m', 'x');
  assert.strictEqual(x.code, 1);
  assert.match(x.err, /the check says no/);
  const good = gated(t, cfg(true));
  good.put({ 'src/small.js': code(4) }); good.git('add', 'src/small.js');
  const y = git(good, 'commit', '-m', 'x');
  assert.strictEqual(y.code, 0, y.err);
  assert.match(y.err, /the check says skipped here/);
});

test('the word check blocks a commit that adds an old word to a label, when the config has words', (t) => {
  const r = gated(t, `module.exports = { ${LIMITS}, words: [ { old: 'folder', new: 'shelf', re: /\\b[Ff]olders?\\b/g } ] };\n`);
  r.put({ 'src/v.js': "  { name: 'M', label: 'Open folder' },\n" }); r.git('add', 'src/v.js');
  const x = git(r, 'commit', '-m', 'x');
  assert.strictEqual(x.code, 1);
  assert.match(x.err, /src\/v\.js:1: old-word: "folder" is now "shelf"/);
});
