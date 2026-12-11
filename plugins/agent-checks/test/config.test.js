// loadConfig: the default with no config, pack lookup (this plugin, another plugin, a path, an inline pack),
// and the errors that must name what is wrong.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repo } = require('./support.js');
const { loadConfig } = require('../lib/config.js');

const write = (r, files) => r.put(files);

test('no config: the generic pack with defaults, and a note that names the config file', (t) => {
  const r = repo(t);
  const c = loadConfig(r.dir);
  assert.deepStrictEqual(c.packs.map((p) => p.name), [ 'generic' ]);
  assert.ok(c.lineRows.some((row) => row.id === 'fixed-wait-server'));
  assert.ok(c.fileRows.some((row) => row.id === 'file-size'));
  assert.deepStrictEqual(c.roots, []);
  assert.match(c.note, /\.claude\/checks\.config\.js/);
});

test('a config with no packs key gets the generic pack; its roots, words and options are kept', (t) => {
  const r = repo(t);
  write(r, { '.claude/checks.config.js': "module.exports = { roots: [ 'src' ], words: [ { old: 'a', new: 'b', re: /\\ba\\b/g } ], options: { x: 1 } };\n" });
  const c = loadConfig(r.dir);
  assert.deepStrictEqual(c.packs.map((p) => p.name), [ 'generic' ]);
  assert.deepStrictEqual(c.roots, [ 'src' ]);
  assert.strictEqual(c.words.length, 1);
  assert.strictEqual(c.options.x, 1);
  assert.strictEqual(c.note, '');
});

test('a pack by path, relative to the repo, and an inline pack; pack words join the config words', (t) => {
  const r = repo(t);
  write(r, {
    'tools/mine.js': "module.exports = { name: 'mine', lineRows: [ { id: 'mine-1', files: () => true, re: /x/, why: 'x' } ], words: [ { old: 'c', new: 'd', re: /c/g } ] };\n",
    '.claude/checks.config.js': "module.exports = { packs: [ 'agent-checks/generic', './tools/mine.js', { name: 'inline', stopRows: [ { id: 's', kind: 'gate', re: /x/ } ] } ], words: [ { old: 'a', new: 'b', re: /a/g } ] };\n"
  });
  const c = loadConfig(r.dir);
  assert.deepStrictEqual(c.packs.map((p) => p.name), [ 'generic', 'mine', 'inline' ]);
  assert.ok(c.lineRows.some((row) => row.id === 'mine-1'));
  assert.ok(c.stopRows.some((row) => row.id === 's'));
  assert.deepStrictEqual(c.words.map((w) => w.old), [ 'a', 'c' ]);
});

test('a row id in two packs fails, naming both packs', (t) => {
  const r = repo(t);
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ 'agent-checks/generic', { name: 'mine', fileRows: [ { id: 'file-size', check: () => false, why: 'x' } ] } ] };\n" });
  assert.throws(() => loadConfig(r.dir), /"file-size".*generic.*mine/);
});

test('the same id in two kinds of row of two packs also fails; a pack named twice fails', (t) => {
  const r = repo(t);
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ { name: 'a', lineRows: [ { id: 'z', files: () => true, re: /z/, why: 'z' } ] }, { name: 'b', fileRows: [ { id: 'z', check: () => false, why: 'z' } ] } ] };\n" });
  assert.throws(() => loadConfig(r.dir), /"z".*\ba\b.*\bb\b/);
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ 'agent-checks/generic', 'agent-checks/generic' ] };\n" });
  assert.throws(() => loadConfig(r.dir), /generic.*twice/);
});

test('another plugin\'s pack is found through the folder it wrote at session start', (t) => {
  const r = repo(t);
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'other-plugin-')));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  fs.mkdirSync(path.join(other, 'packs'));
  fs.writeFileSync(path.join(other, 'packs', 'extra.js'), "module.exports = { name: 'extra', hints: [ { id: 'h', tool: 'Bash', check: () => '' } ] };\n");
  fs.mkdirSync(path.join(r.dir, '.git', 'agent-checks', 'roots'), { recursive: true });
  fs.writeFileSync(path.join(r.dir, '.git', 'agent-checks', 'roots', 'other-plugin'), other + '\n');
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ 'other-plugin/extra' ] };\n" });
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'extra' ]);
});

test('a plugin that is not there gives an error that names it and says how it is found', (t) => {
  const r = repo(t);
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ 'missing-plugin/rules' ] };\n" });
  assert.throws(() => loadConfig(r.dir), /missing-plugin.*session/s);
});

test('a pack in a sibling plugin folder is found without the session file (a checkout of both plugins)', (t) => {
  const r = repo(t);
  const sibling = path.join(__dirname, '..', '..', 'zz-test-sibling');
  fs.mkdirSync(path.join(sibling, 'packs'), { recursive: true });
  t.after(() => fs.rmSync(sibling, { recursive: true, force: true }));
  fs.writeFileSync(path.join(sibling, 'packs', 'p.js'), "module.exports = { name: 'sib' };\n");
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ 'zz-test-sibling/p' ] };\n" });
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'sib' ]);
});

test('a config that throws is reported with the file name', (t) => {
  const r = repo(t);
  write(r, { '.claude/checks.config.js': "throw new Error('oops');\n" });
  assert.throws(() => loadConfig(r.dir), /checks\.config\.js.*oops/s);
});

test('a config that names no packs also loads every pack of each plugin that wrote its folder; a stale folder is left', (t) => {
  const r = repo(t);
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'other-plugin-')));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  fs.mkdirSync(path.join(other, 'packs'));
  fs.writeFileSync(path.join(other, 'packs', 'extra.js'), "module.exports = { name: 'extra', fileRows: [ { id: 'x', check: () => false, why: 'x' } ] };\n");
  const roots = path.join(r.dir, '.git', 'agent-checks', 'roots');
  fs.mkdirSync(roots, { recursive: true });
  fs.writeFileSync(path.join(roots, 'other-plugin'), other + '\n');
  fs.writeFileSync(path.join(roots, 'gone-plugin'), path.join(other, 'no-such-folder') + '\n');
  fs.writeFileSync(path.join(roots, 'agent-checks'), path.join(__dirname, '..') + '\n');
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'generic', 'extra' ]);
  write(r, { '.claude/checks.config.js': "module.exports = { roots: [ 'src' ] };\n" });
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'generic', 'extra' ]);
  write(r, { '.claude/checks.config.js': "module.exports = { packs: [ 'agent-checks/generic' ] };\n" });
  assert.deepStrictEqual(loadConfig(r.dir).packs.map((p) => p.name), [ 'generic' ], 'a config that names packs gets only those');
});
