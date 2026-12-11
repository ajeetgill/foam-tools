// The rule engine (lib/rules.js through scripts/check.js): lint-ok, warnings and exit codes, moved and renamed
// lines, the row keys (skip, when, firstInFile, grows, moved) and file rows. The rows are made up for the test.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { repo, checkChange, checkAll, caught, lines, ind } = require('./support.js');

const CONFIG = `module.exports = { packs: [ {
  name: 'demo',
  lineRows: [
    { id: 'no-todo', files: (f) => /\\.js$/.test(f), re: /TO${''}DO/, why: 'a to-do note; file an issue instead' },
    { id: 'soft', files: () => true, re: /XX${''}X/, warn: true, why: 'a marker' },
    { id: 'hack', files: () => true, re: /HA${''}CK/, moved: true, why: 'a hack' },
    { id: 'first', files: () => true, re: /FIR${''}ST/, firstInFile: true, why: 'the first one in the file' },
    { id: 'grow', files: () => true, re: /GR${''}OW/, grows: true, why: 'one more' },
    { id: 'picky', files: () => true, re: /PI${''}CK/, skip: /but not this/, when: (text) => ! /nor this/.test(text), why: 'picky' }
  ],
  fileRows: [
    { id: 'detail', check: (f, text) => /DET${''}AIL/.test(text) ? 'the detail' : false, why: 'a file rule' },
    { id: 'many', warn: true, check: (f, text) => text.includes('MA${''}NY') ? [ { line: 1, text: 'one' }, { line: 2, text: 'two' } ] : false, why: 'per line' }
  ]
} ] };\n`;
// built apart so this file holds none of the markers itself
const TODO = 'TO' + 'DO', XXX = 'XX' + 'X', HACK = 'HA' + 'CK', FIRST = 'FIR' + 'ST', GROW = 'GR' + 'OW', PICK = 'PI' + 'CK';

test('a lint-ok with no reason does not opt out, and the finding says why; with a reason it does', (t) => {
  const bare = checkChange(t, { 'a.js': '// a\n' }, { 'a.js': '// a\n// ' + TODO + ' x // lint-ok: no-todo\n' }, CONFIG);
  assert.ok(caught(bare.out, 'no-todo', 'a.js'), bare.out);
  assert.match(bare.out, /needs a reason after the rule name/);
  const ok = checkChange(t, { 'a.js': '// a\n' }, { 'a.js': '// a\n// ' + TODO + ' x // lint-ok: no-todo kept on purpose\n' }, CONFIG);
  assert.ok(! caught(ok.out, 'no-todo', 'a.js'), ok.out);
  assert.strictEqual(ok.code, 0, ok.out);
});

test('an error exits 1 and keeps the finding form; a warning prints and exits 0', (t) => {
  const err = checkChange(t, { 'a.js': '// a\n' }, { 'a.js': '// a\n// ' + TODO + '\n' }, CONFIG);
  assert.strictEqual(err.code, 1, err.out);
  assert.match(err.out, /^\[agent-checks\] a\.js:2: no-todo: a to-do note; file an issue instead\n {4}\/\/ TO/m);
  const warn = checkChange(t, { 'a.js': '// a\n' }, { 'a.js': '// a\n// ' + XXX + '\n' }, CONFIG);
  assert.strictEqual(warn.code, 0, warn.out);
  assert.match(warn.out, /a\.js:2: soft \(warning\): a marker/);
  assert.match(warn.out, /\[agent-checks\] 1 added lines checked, 1 findings/);
});

test('files() limits a row to its files', (t) => {
  const r = checkChange(t, { 'a.md': '# a\n' }, { 'a.md': '# a\n' + TODO + '\n' }, CONFIG);
  assert.ok(! r.out.includes('no-todo'), r.out);
});

test('moved: a re-indented line passes, the same line newly added fails; a row without moved fires on both', (t) => {
  const before = { 'a.js': ind(2, 'function a() {') + ind(4, '// ' + HACK) + ind(2, '}') };
  const after = { 'a.js': ind(2, 'code: function() {') + ind(6, '// ' + HACK) + ind(2, '}') };
  assert.ok(! caught(checkChange(t, before, after, CONFIG).out, 'hack', 'a.js'));
  assert.ok(caught(checkChange(t, { 'a.js': '// none\n' }, after, CONFIG).out, 'hack', 'a.js'));
  const changed = checkChange(t, before, { 'a.js': ind(6, '// ' + HACK + ' more') }, CONFIG);
  assert.ok(caught(changed.out, 'hack', 'a.js'), changed.out);
  const todo = checkChange(t, { 'a.js': ind(2, '// ' + TODO) }, { 'a.js': ind(6, '// ' + TODO) }, CONFIG);
  assert.ok(caught(todo.out, 'no-todo', 'a.js'), todo.out);
});

test('firstInFile: a file that already had a match is left; a new file is caught', (t) => {
  assert.ok(! caught(checkChange(t, { 'a.md': FIRST + ' one\n' }, { 'a.md': FIRST + ' one\n' + FIRST + ' two\n' }, CONFIG).out, 'first', 'a.md'));
  assert.ok(caught(checkChange(t, { 'b.md': 'x\n' }, { 'a.md': FIRST + ' one\n' }, CONFIG).out, 'first', 'a.md'));
});

test('grows: an edited, moved or traded line passes; one more fails', (t) => {
  const before = { 'a.md': GROW + ' a\n' + GROW + ' b\nend\n' };
  assert.ok(! checkChange(t, before, { 'a.md': GROW + ' a\n' + GROW + ' b2\nend\n' }, CONFIG).out.includes(': grow'));
  assert.ok(! checkChange(t, before, { 'a.md': GROW + ' c\nend\n' + GROW + ' a\n' }, CONFIG).out.includes(': grow'));
  assert.ok(caught(checkChange(t, before, { 'a.md': GROW + ' a\n' + GROW + ' b\n' + GROW + ' c\nend\n' }, CONFIG).out, 'grow', 'a.md'));
});

test('skip and when leave a line', (t) => {
  const r = checkAll(t, { 'a.md': PICK + ' one\n' + PICK + ' but not this\n' + PICK + ' nor this\n' }, CONFIG);
  assert.strictEqual(r.out.split('\n').filter((l) => l.includes(': picky')).length, 1, r.out);
});

test('a file row adds its detail; a file row may return one finding per line', (t) => {
  const r = checkAll(t, { 'a.md': 'DET' + 'AIL\n', 'b.md': 'MA' + 'NY\n' }, CONFIG);
  assert.match(r.out, /a\.md: detail: a file rule\n {4}the detail/);
  assert.match(r.out, /b\.md:1: many \(warning\): per line\n {4}one/);
  assert.match(r.out, /b\.md:2: many \(warning\): per line\n {4}two/);
  assert.strictEqual(r.code, 1, r.out);
});

test('--staged reads the index, not the working tree', (t) => {
  const r = repo(t);
  r.put({ '.claude/checks.config.js': CONFIG });
  r.commit({ 'a.js': '// a\n' });
  r.put({ 'a.js': '// a\n// ' + TODO + '\n' }); r.git('add', 'a.js');
  r.put({ 'a.js': '// a\n' });
  const x = r.script('scripts/check.js', [ '--staged' ]);
  assert.ok(caught(x.out, 'no-todo', 'a.js'), x.out);
  r.git('checkout', '--', 'a.js'); r.git('reset', '-q');
  r.put({ 'a.js': '// a\n// ' + TODO + '\n' });
  assert.ok(! caught(r.script('scripts/check.js', [ '--staged' ]).out, 'no-todo', 'a.js'), 'an unstaged line is not checked');
});

test('a pure rename is clean; a renamed file keeps its old text for the line rows', (t) => {
  const r = repo(t);
  r.put({ '.claude/checks.config.js': CONFIG });
  r.commit({ 'a/s.md': FIRST + ' x\n' + lines(30) });
  r.mv('a/s.md', 'b/s.md');
  r.put({ 'b/s.md': FIRST + ' x\n' + lines(30) + FIRST + ' y\n' });
  r.git('add', '-A'); r.git('commit', '-q', '-m', 'mv');
  const x = r.script('scripts/check.js', [ 'HEAD~1', 'HEAD' ]);
  assert.ok(! caught(x.out, 'first', 'b/s.md'), x.out);
  assert.strictEqual(x.code, 0, x.out);
});

test('a file whose name has a space is read', (t) => {
  assert.ok(caught(checkChange(t, { 'my a.js': '// a\n' }, { 'my a.js': '// a\n// ' + TODO + '\n' }, CONFIG).out, 'no-todo', 'my a.js'));
});

test('options.exclude leaves a folder out of the diff', (t) => {
  const cfg = CONFIG.replace("packs: [ {", "options: { exclude: [ 'vendor' ] }, packs: [ {");
  const r = checkChange(t, { 'x.md': 'x\n' }, { 'vendor/a.js': '// ' + TODO + '\n', 'b.js': '// ' + TODO + '\n' }, cfg);
  assert.ok(caught(r.out, 'no-todo', 'b.js') && ! caught(r.out, 'no-todo', 'vendor/a.js'), r.out);
});

test('a broken config stops the check with exit 1 and names the problem', (t) => {
  const r = checkChange(t, { 'x.md': 'x\n' }, { 'y.md': 'y\n' }, "module.exports = { packs: [ './no-such-pack.js' ] };\n");
  assert.strictEqual(r.code, 1);
  assert.match(r.out + r.err, /no-such-pack\.js/);
});

test('an item of a per-line file row may name its own id and level: an error item blocks, a warn item does not', (t) => {
  const cfg = `module.exports = { packs: [ { name: 'demo', fileRows: [
    { id: 'audit', warn: true, why: 'the audit',
      check: (f, text) => /AU${''}DIT/.test(text) ? [ { line: 1, text: 'a', id: 'audit-hard', warn: false, why: 'hard one' }, { line: 2, text: 'b', id: 'audit-soft', warn: true } ] : false }
  ] } ] };\n`;
  const r = checkChange(t, { 'x.md': 'x\n' }, { 'c.md': 'AU' + 'DIT\nsecond\n' }, cfg);
  assert.match(r.out, /c\.md:1: audit-hard: hard one\n {4}a/);
  assert.match(r.out, /c\.md:2: audit-soft \(warning\): the audit\n {4}b/);
  assert.strictEqual(r.code, 1, r.out);
  const soft = checkChange(t, { 'x.md': 'x\n' }, { 'c.md': 'AU' + 'DIT\n' }, cfg.replace("warn: false, ", ''));
  assert.match(soft.out, /c\.md:1: audit-hard \(warning\): hard one/);
  assert.strictEqual(soft.code, 0, soft.out);
});
