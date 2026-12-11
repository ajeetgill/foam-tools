// testGate: `registry` (each test class is in its folder's pom.js and tests.jrl, and in a list file when the config
// names some) and `summary` (a test run told truthfully: a class that printed no check did not run).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { repo } = require('./support.js');

const GATE = path.join('..', 'foam3-traps', 'lib', 'testGate.js');
const TEST_CLASS = "foam.CLASS({ package: 'com.x.mod.test', name: 'FooTest', extends: 'foam.core.test.Test' });\n";

// A repo with one test class and the registrations given; returns the registry output.
function registry(t, { pom = '', jrl = '', list = null, first = "{ name: 'BarTest', flags: 'js&test' }", src = 'src' } = {}) {
  const r = repo(t);
  const files = {
    [src + '/com/x/mod/test/FooTest.js']: TEST_CLASS,
    [src + '/com/x/mod/test/pom.js']: 'foam.POM({ files: [ ' + first + ',\n' + pom + ' ] });\n',
    [src + '/com/x/mod/test/tests.jrl']: jrl
  };
  if ( list !== null ) {
    files['lists/server.txt'] = 'BarTest\n' + list;
    files['lists/client.txt'] = '# none yet\n';
    files['.claude/checks.config.js'] = "module.exports = { options: { testLists: [ 'lists/server.txt', 'lists/client.txt' ] } };\n";
  }
  if ( src !== 'src' ) files['.claude/checks.config.js'] = "module.exports = { roots: [ '" + src + "' ] };\n";
  r.commit(files);
  const x = r.script(GATE, [ 'registry' ]);
  return { out: x.out + x.err, code: x.code };
}

test('a test in no pom.js, tests.jrl or list: each finding names the file and the line to add', (t) => {
  const { out, code } = registry(t, { list: '' });
  assert.match(out, /not in src\/com\/x\/mod\/test\/pom\.js\. Add to its files list: \{ name: 'FooTest', flags: 'js&test' \},/);
  assert.match(out, /not in src\/com\/x\/mod\/test\/tests\.jrl.*Add the line: p\(\{"class":"com\.x\.mod\.test\.FooTest","id":"FooTest"/);
  assert.match(out, /not in the test lists\. Add the line "FooTest" to one of: lists\/server\.txt, lists\/client\.txt/);
  assert.strictEqual(code, 1);
});

test('a fully registered test has no finding', (t) => {
  const { out, code } = registry(t, { pom: "{ name: 'FooTest' }", jrl: 'p({"class":"com.x.mod.test.FooTest","id":"FooTest"})\n', list: 'FooTest\n' });
  assert.match(out, /0 findings/);
  assert.strictEqual(code, 0, out);
});

test('with no list files named, only pom.js and tests.jrl are checked, and one line says so', (t) => {
  const { out } = registry(t, { pom: "{ name: 'FooTest' }", jrl: 'p({"class":"com.x.mod.test.FooTest","id":"FooTest"})\n' });
  assert.strictEqual(out.split('\n').filter((l) => /no test lists named/.test(l)).length, 1, out);
  assert.match(out, /0 findings/);
  const missing = registry(t, {});
  assert.match(missing.out, /not in src\/com\/x\/mod\/test\/pom\.js/);
  assert.doesNotMatch(missing.out, /not in the test lists/);
});

test('the source folders come from the config, and a repo with no source folder has nothing to check', (t) => {
  assert.match(registry(t, { src: 'app' }).out, /not in app\/com\/x\/mod\/test\/pom\.js/);
  const r = repo(t);
  r.commit({ 'README.md': 'x\n' });
  const x = r.script(GATE, [ 'registry' ]);
  assert.strictEqual(x.code, 0, x.err);
  assert.match(x.out, /0 findings/);
});

test('the package comes from the class itself; the flags from a *Test entry, else js and java', (t) => {
  const r = repo(t);
  r.commit({ 'src/elsewhere/test/FooTest.js': TEST_CLASS, 'src/elsewhere/test/pom.js': "foam.POM({ files: [ { name: 'Helper', flags: 'java&test' } ] });\n", 'src/elsewhere/test/tests.jrl': '' });
  const out = r.script(GATE, [ 'registry' ]).out;
  assert.match(out, /"class":"com\.x\.mod\.test\.FooTest"/);
  assert.match(out, /name: 'FooTest', flags: 'js&test\|java&test' \}/);
  assert.match(registry(t, { first: "{ name: 'Helper', flags: 'java&test' },\n{ name: 'BarTest', flags: 'js&test' }" }).out, /name: 'FooTest', flags: 'js&test' \}/);
});

test('an untracked test class is work in progress: not judged', (t) => {
  const r = repo(t);
  r.commit({ 'README.md': 'x\n' });
  r.put({ 'src/a/test/FooTest.js': TEST_CLASS });
  assert.match(r.script(GATE, [ 'registry' ]).out, /0 findings/);
});

// ---- summary: log shapes are foam3's own (a header line per class, its check lines, then the report) ----
const ok = (m) => `\t✓ SUCCESS: ${m}`;
const bad = (m) => `\t✘ FAILURE: ${m}`;
const STALL = 'Client tests made no progress for 30 seconds after 5 results. Tests may still be running in the browser.';

function summary(t, text, names, files = {}) {
  const r = repo(t);
  r.commit({ 'README.md': 'x\n', ...files });
  fs.writeFileSync(path.join(r.dir, 'client.log'), text);
  const x = r.script(GATE, [ 'summary', path.join(r.dir, 'client.log'), names.join(','), 'Client tests' ]);
  return { out: x.out, code: x.code, dir: r.dir };
}

test('a class that printed its header and no check does not count as run', (t) => {
  const r = summary(t, [ 'AlphaTest', ok('a'), 'BetaTest', 'GammaTest', 'TEST REPORT CLIENT - TEST CASES: 3, TESTS: 1', ' PASSED: 1 ', ' FAILED: 0 ', '' ].join('\n'), [ 'AlphaTest', 'BetaTest', 'GammaTest' ]);
  assert.match(r.out, /1 of 3 ran/);
  assert.match(r.out, /- BetaTest/);
  assert.match(r.out, /- GammaTest/);
  assert.match(r.out, /Result: NOT GREEN/);
  assert.strictEqual(r.code, 1);
});

test('a stalled run names the class it stalled in and how many after it did not run', (t) => {
  const r = summary(t, [ 'AlphaTest', ok('a'), 'BetaTest', ok('b'), 'StuckTest', 'DeltaTest', 'EpsilonTest',
    'TEST REPORT CLIENT - TEST CASES: 5, TESTS: 3', ' PASSED: 2 ', ' FAILED: 1 ', 'StuckTest', bad(STALL), '' ].join('\n'), [ 'AlphaTest', 'BetaTest', 'StuckTest', 'DeltaTest', 'EpsilonTest' ]);
  assert.match(r.out, /^STALLED at or just before StuckTest: it and 2 classes after it reported no check$/m);
  assert.match(r.out, /2 of 5 ran/);
  assert.strictEqual(r.code, 1);
});

test('every failed check is counted and listed in a file, even past a blank line in the report', (t) => {
  const fails = Array.from({ length: 16 }, (_, i) => bad(`check ${i + 1}: wrong`));
  fails.splice(12, 0, '');
  const r = summary(t, [ 'AlphaTest', ok('a'), ...fails, 'TEST REPORT CLIENT - TEST CASES: 1, TESTS: 17', ' PASSED: 1 ', ' FAILED: 16 ',
    'AlphaTest', ...fails, '', 'Shutting down Jetty server with the shutdown hook.', '' ].join('\n'), [ 'AlphaTest' ]);
  assert.match(r.out, /16 failed/);
  const file = /(\S+\.failed\.txt)/.exec(r.out);
  assert.ok(file, 'the screen names the file with the full list');
  assert.strictEqual(fs.readFileSync(file[1], 'utf8').split('\n').filter((l) => /check \d+: wrong/.test(l)).length, 16);
  assert.ok(r.out.split('\n').filter((l) => /check \d+: wrong/.test(l)).length <= 5, 'the screen does not print the long list');
});

test('a class set to onlyReportFailed that printed no check counts as run in a finished run, not in a stalled one', (t) => {
  const quiet = { 'src/a/test/tests.jrl': 'p({"class":"a.test.QuietTest","id":"QuietTest","onlyReportFailed":true})\n' };
  const done = summary(t, [ 'AlphaTest', ok('a'), 'QuietTest', 'TEST REPORT CLIENT - TEST CASES: 2, TESTS: 90', ' PASSED: 90 ', ' FAILED: 0 ', '' ].join('\n'), [ 'AlphaTest', 'QuietTest' ], quiet);
  assert.match(done.out, /2 of 2 ran/);
  assert.match(done.out, /Result: green/);
  assert.strictEqual(done.code, 0, done.out);
  const stalled = summary(t, [ 'AlphaTest', ok('a'), 'QuietTest', 'TEST REPORT CLIENT - TEST CASES: 2, TESTS: 1', ' PASSED: 0 ', ' FAILED: 1 ', 'QuietTest', bad(STALL), '' ].join('\n'), [ 'AlphaTest', 'QuietTest' ], quiet);
  assert.match(stalled.out, /1 of 2 ran/);
});

test('a summary is one run-tests event in the event log', (t) => {
  const r = summary(t, [ 'AlphaTest', ok('a'), 'TEST REPORT CLIENT - TEST CASES: 1, TESTS: 1', ' PASSED: 1 ', ' FAILED: 0 ', '' ].join('\n'), [ 'AlphaTest' ]);
  const events = fs.readFileSync(path.join(r.dir, '.git', 'harness', 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepStrictEqual(events.map((e) => [ e.hook, e.result, e.detail.split('\n')[0] ]), [ [ 'run-tests', 'pass', 'Client tests: AlphaTest' ] ]);
});
