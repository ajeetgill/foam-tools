// The generic pack: file-size (a big code file may shrink or stay, never grow), fixed-wait (a fixed wait in a script
// test blocks) and fixed-wait-server (a fixed sleep in a test is a warning). No config in these repos: the defaults apply.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { repo, checkChange, caught, lines, ind } = require('./support.js');

const SIZE = 'file-size';

test('file-size blocks a code file over 800 lines that grows, as an error, and gives the numbers', (t) => {
  const r = checkChange(t, { 'src/a/A.js': lines(801) }, { 'src/a/A.js': lines(802) });
  assert.ok(caught(r.out, SIZE, 'src/a/A.js'), r.out);
  assert.ok(! r.out.includes(SIZE + ' (warning)'), r.out);
  assert.match(r.out, /802 lines, was 801, limit 800/);
  assert.strictEqual(r.code, 1);
});

test('file-size passes a big file that shrinks or stays the same length', (t) => {
  assert.ok(! caught(checkChange(t, { 'a.js': lines(900) }, { 'a.js': lines(850) }).out, SIZE, 'a.js'));
  assert.ok(! caught(checkChange(t, { 'a.js': lines(900) }, { 'a.js': lines(900).replace('// line 5\n', '// changed\n') }).out, SIZE, 'a.js'));
});

test('file-size blocks a new file over the limit, passes one at the limit, and reads every folder by default', (t) => {
  assert.ok(caught(checkChange(t, { 'b.js': lines(3) }, { 'b.js': lines(3), 'lib/a.js': lines(801) }).out, SIZE, 'lib/a.js'));
  assert.ok(! caught(checkChange(t, { 'b.js': lines(3) }, { 'a.js': lines(800) }).out, SIZE, 'a.js'));
  assert.ok(caught(checkChange(t, { 'x.md': 'x\n' }, { 'tools/x.ts': lines(801) }).out, SIZE, 'tools/x.ts'));
  assert.ok(! caught(checkChange(t, { 'x.md': 'x\n' }, { 'notes.md': lines(900) }).out, SIZE, 'notes.md'), 'only code files');
});

test('file-size uses 1,500 for a test file', (t) => {
  assert.ok(! caught(checkChange(t, { 'src/test/ATest.js': lines(1000) }, { 'src/test/ATest.js': lines(1200) }).out, SIZE, 'src/test/ATest.js'));
  assert.ok(caught(checkChange(t, { 'src/test/ATest.js': lines(1501) }, { 'src/test/ATest.js': lines(1502) }).out, SIZE, 'src/test/ATest.js'));
  assert.ok(caught(checkChange(t, { 'a.test.mjs': lines(1501) }, { 'a.test.mjs': lines(1502) }).out, SIZE, 'a.test.mjs'));
  assert.ok(! caught(checkChange(t, { 'a.test.mjs': lines(1000) }, { 'a.test.mjs': lines(1100) }).out, SIZE, 'a.test.mjs'));
});

test('file-size skips vendor and node_modules by default, and what the config skips', (t) => {
  const r = checkChange(t, { 'vendor/x.js': lines(900), 'node_modules/y.js': lines(900) }, { 'vendor/x.js': lines(950), 'node_modules/y.js': lines(950) });
  assert.ok(! r.out.includes(SIZE), r.out);
  const cfg = "module.exports = { options: { fileSize: { skip: [ /^gen\\// ], code: 100, test: 200 } } };\n";
  const s = checkChange(t, { 'gen/x.js': lines(150), 'a.js': lines(101) }, { 'gen/x.js': lines(160), 'a.js': lines(102) }, cfg);
  assert.ok(! caught(s.out, SIZE, 'gen/x.js') && caught(s.out, SIZE, 'a.js'), s.out);
  assert.match(s.out, /limit 100/);
});

test('file-size reads only the configured roots when roots are set', (t) => {
  const cfg = "module.exports = { roots: [ 'src' ] };\n";
  const r = checkChange(t, { 'x.md': 'x\n' }, { 'src/a.js': lines(801), 'scripts/b.js': lines(801) }, cfg);
  assert.ok(caught(r.out, SIZE, 'src/a.js') && ! caught(r.out, SIZE, 'scripts/b.js'), r.out);
});

test('file-size opt-out needs a comment with a reason, in the first 5 lines', (t) => {
  const bare = '// lint-ok: ' + SIZE;
  assert.ok(caught(checkChange(t, { 'a.js': lines(900, bare) }, { 'a.js': lines(950, bare) }).out, SIZE, 'a.js'));
  const inString = "const s = 'lint-ok: " + SIZE + " a reason';";
  assert.ok(caught(checkChange(t, { 'a.js': lines(900, inString) }, { 'a.js': lines(950, inString) }).out, SIZE, 'a.js'));
  const mark = '// lint-ok: ' + SIZE + ' a generated table';
  assert.ok(! caught(checkChange(t, { 'a.js': lines(900, mark) }, { 'a.js': lines(950, mark) }).out, SIZE, 'a.js'));
  const late = [ '// 1', '// 2', '// 3', '// 4', '// 5', mark ].join('\n') + '\n' + lines(940);
  assert.ok(caught(checkChange(t, { 'a.js': late }, { 'a.js': late + '// more\n' }).out, SIZE, 'a.js'));
});

test('file-size counts a last line with no newline, and a name with a space', (t) => {
  assert.ok(caught(checkChange(t, { 'a.js': lines(800) }, { 'a.js': lines(801).slice(0, -1) }).out, SIZE, 'a.js'));
  assert.ok(caught(checkChange(t, { 'my a.js': lines(801) }, { 'my a.js': lines(802) }).out, SIZE, 'my a.js'));
});

test('file-size --staged reads the staged file, not the working tree', (t) => {
  const staged = (committed, inIndex, onDisk) => {
    const r = repo(t);
    r.commit({ 'a.js': committed });
    r.put({ 'a.js': inIndex }); r.git('add', 'a.js');
    r.put({ 'a.js': onDisk });
    return r.script('scripts/check.js', [ '--staged' ]);
  };
  assert.ok(! caught(staged(lines(900), lines(850), lines(950)).out, SIZE, 'a.js'));
  assert.ok(caught(staged(lines(900), lines(950), lines(850)).out, SIZE, 'a.js'));
});

test('file-size blocks a renamed file over the limit that grows', (t) => {
  const r = repo(t);
  r.commit({ 'a/A.js': lines(900) });
  r.mv('a/A.js', 'b/B.js');
  r.put({ 'b/B.js': lines(960) });
  r.git('add', '-A'); r.git('commit', '-q', '-m', 'mv');
  const x = r.script('scripts/check.js', [ 'HEAD~1', 'HEAD' ]);
  assert.ok(caught(x.out, SIZE, 'b/B.js'), x.out);
  assert.strictEqual(x.code, 1, x.out);
});

// built apart so this file's own lines are not sleeps
const SLEEP = '      Thread.sle' + 'ep(50);';
test('a fixed sleep in a test is a warning that never blocks; a lint-ok with a reason clears it', (t) => {
  const r = checkChange(t, { 'src/test/ATest.java': '// t\n' }, { 'src/test/ATest.java': '// t\n' + SLEEP + '\n' });
  assert.match(r.out, /fixed-wait-server \(warning\)/);
  assert.strictEqual(r.code, 0, r.out);
  const ok = checkChange(t, { 'src/test/ATest.java': '// t\n' }, { 'src/test/ATest.java': '// t\n' + SLEEP + ' // lint-ok: fixed-wait-server a clock gap\n' });
  assert.ok(! ok.out.includes('fixed-wait'), ok.out);
});

test('a sleep in a loop is a poll; a re-indented sleep only moved; a sleep outside a test is not read', (t) => {
  const loop = checkChange(t, { 'test/a.test.js': '// t\n' }, { 'test/a.test.js': '// t\n      while ( ! done() ) {\n' + SLEEP + '\n      }\n' });
  assert.ok(! loop.out.includes('fixed-wait'), loop.out);
  const moved = checkChange(t, { 'test/a.test.js': ind(2, SLEEP.trim()) }, { 'test/a.test.js': ind(6, SLEEP.trim()) });
  assert.ok(! moved.out.includes('fixed-wait'), moved.out);
  const app = checkChange(t, { 'src/a.js': '// t\n' }, { 'src/a.js': '// t\n' + SLEEP + '\n' });
  assert.ok(! app.out.includes('fixed-wait'), app.out);
  const data = checkChange(t, { 'test/streams/x.jsonl': '{}\n' }, { 'test/streams/x.jsonl': '{}\n' + SLEEP + '\n' });
  assert.ok(! data.out.includes('fixed-wait'), data.out);
});

// fixed-wait: a script test that waits a fixed time. Built apart so this file's own lines are not fixed waits.
const WAIT = (ms) => '      await this.wa' + 'it(' + ms + ');';
const TIMER = (ms) => '      setTime' + 'out(done, ' + ms + ');';
test('fixed-wait blocks a fixed wait or timer in a test, as an error, and says what to wait for', (t) => {
  for ( const line of [ WAIT(100), TIMER(250), '      await sle' + 'ep(500);' ] ) {
    const r = checkChange(t, { 'src/test/ATest.js': '// t\n' }, { 'src/test/ATest.js': '// t\n' + line + '\n' });
    assert.ok(caught(r.out, 'fixed-wait', 'src/test/ATest.js'), line + '\n' + r.out);
    assert.ok(! r.out.includes('fixed-wait (warning)'), r.out);
    assert.match(r.out, /wait for what the screen or state shows, not a fixed time/);
    assert.strictEqual(r.code, 1, r.out);
  }
});

test('fixed-wait leaves wait(0), a short timer, a poll in a loop, a lint-ok with a why, a moved line, a server sleep and app code', (t) => {
  const near = checkChange(t, { 'src/test/ATest.js': '// t\n' }, { 'src/test/ATest.js': [
    '// t',
    WAIT(0),
    '      setTime' + 'out(done, 5);',
    '      while ( ! done() ) ' + WAIT(20).trim(),
    WAIT(100) + ' // lint-ok: fixed-wait a stand-in that hangs on purpose',
    '      x.test(await stays(function() { return calls === 1; }, 100), "one call");',
    ''
  ].join('\n') });
  assert.ok(! near.out.includes('fixed-wait'), near.out);
  assert.strictEqual(near.code, 0, near.out);
  const bare = checkChange(t, { 'src/test/ATest.js': '// t\n' }, { 'src/test/ATest.js': '// t\n' + WAIT(100) + ' // lint-ok: fixed-wait\n' });
  assert.ok(caught(bare.out, 'fixed-wait', 'src/test/ATest.js'), 'a lint-ok needs a why: ' + bare.out);
  const moved = checkChange(t, { 'src/test/ATest.js': ind(2, WAIT(100).trim()) }, { 'src/test/ATest.js': ind(6, WAIT(100).trim()) });
  assert.ok(! moved.out.includes('fixed-wait'), moved.out);
  const server = checkChange(t, { 'src/test/ATest.java': '// t\n' }, { 'src/test/ATest.java': '// t\n' + SLEEP + '\n' });
  assert.ok(! /: fixed-wait: /.test(server.out) && server.out.includes('fixed-wait-server (warning)'), server.out);
  const app = checkChange(t, { 'src/a.js': '// t\n' }, { 'src/a.js': '// t\n' + WAIT(100) + '\n' });
  assert.ok(! app.out.includes('fixed-wait'), app.out);
  const data = checkChange(t, { 'test/streams/x.jsonl': '{}\n' }, { 'test/streams/x.jsonl': '{}\n{"command":"sle' + 'ep(5000)"}\n' });
  assert.ok(! data.out.includes('fixed-wait'), data.out);
});
