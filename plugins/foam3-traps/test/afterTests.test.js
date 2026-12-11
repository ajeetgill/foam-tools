// The check after a test run: a foam3 build run with a test list is green only if every asked-for test ran and
// none failed or was skipped, whatever the exit code said. It reads the saved log (> file, tee file), else what the
// command printed, and logs one after-tests event.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { repo, PLUGIN } = require('./support.js');

const hookJson = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

// foam3's log shapes: the command line, a header line per class, its check lines, then the report
const report = (passed, failed) => [ 'TEST REPORT SERVER - TEST CASES: 2', ` PASSED: ${passed} `, ` FAILED: ${failed} `, '' ];
const LOG = {
  clean: [ 'server-tests:AlphaTest,BetaTest', 'AlphaTest', '\t✓ SUCCESS: a', 'BetaTest', '\t✓ SUCCESS: b', ...report(2, 0) ],
  failed: [ 'server-tests:AlphaTest,BetaTest', 'AlphaTest', '\t✓ SUCCESS: a', 'BetaTest', '\t✘ FAILURE: b', ...report(1, 1), 'BetaTest', '\t✘ FAILURE: b', '' ],
  notRun: [ 'server-tests:AlphaTest,BetaTest', 'AlphaTest', '\t✓ SUCCESS: a', 'Test not run: BetaTest', ...report(1, 0) ],
  skipped: [ 'server-tests:AlphaTest,BetaTest', 'AlphaTest', '\t✓ SUCCESS: a', 'BetaTest', '\t✓ SUCCESS: b', 'SKIPPED: the server is not up', ...report(2, 0) ]
};

function app(t, { foam3 = true } = {}) {
  const r = repo(t);
  r.commit(foam3 ? { 'foam3/src/foam/a.js': '//\n' } : { 'README.md': 'x\n' });
  return r;
}
function after(r, command, { log = null, stdout = '', background = false, cwd = r.dir } = {}) {
  if ( log ) fs.writeFileSync(path.join(r.dir, 'run.log'), log.join('\n'));
  const input = { session_id: 's1', cwd, tool_name: 'Bash', tool_input: { command, run_in_background: background }, tool_response: { stdout, stderr: '' } };
  const x = spawnSync('node', [ path.join(PLUGIN, 'scripts', 'hook.js'), 'PostToolUse' ], { cwd, input: JSON.stringify(input), encoding: 'utf8' });
  return { code: x.status, err: x.stderr, out: x.stdout };
}
const events = (r) => {
  const f = path.join(r.dir, '.git', 'harness', 'events.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map(JSON.parse).filter((e) => e.hook === 'after-tests') : [];
};
const RUN = './build.sh -W9091 server-tests:AlphaTest,BetaTest > run.log 2>&1';

test('the plugin runs the check after a Bash call', () => {
  const post = hookJson.hooks.PostToolUse;
  assert.ok(post && post.some((h) => h.matcher === 'Bash' && h.hooks.some((x) => x.args.includes('PostToolUse'))), JSON.stringify(hookJson));
});

test('a run whose saved log has a failed test is not green: told on stderr, exit 2, one blocked event', (t) => {
  const r = app(t);
  const x = after(r, RUN, { log: LOG.failed });
  assert.strictEqual(x.code, 2, x.err);
  assert.match(x.err, /This test run is not green, whatever the exit code said:/);
  assert.match(x.err, /FAILED: 1/);
  assert.doesNotMatch(x.err, / findings$/m);
  assert.deepStrictEqual(events(r).map((e) => [ e.result, e.session ]), [ [ 'blocked', 's1' ] ]);
});

test('a test that did not run, or was skipped, is not green either', (t) => {
  const r = app(t);
  const notRun = after(r, RUN, { log: LOG.notRun });
  assert.strictEqual(notRun.code, 2, notRun.err);
  assert.match(notRun.err, /Test not run: BetaTest/);
  const skipped = after(r, RUN, { log: LOG.skipped });
  assert.strictEqual(skipped.code, 2, skipped.err);
  assert.match(skipped.err, /a test was skipped/);
});

test('a clean run passes quietly and logs one pass event', (t) => {
  const r = app(t);
  const x = after(r, RUN, { log: LOG.clean });
  assert.strictEqual(x.code, 0, x.err);
  assert.strictEqual(x.err + x.out, '');
  assert.deepStrictEqual(events(r).map((e) => e.result), [ 'pass' ]);
});

test('with no saved log it reads what the command printed; a cut-off print with no report is not judged', (t) => {
  const r = app(t);
  const printed = after(r, './build.sh server-tests:AlphaTest,BetaTest 2>&1 | tail -5', { stdout: report(1, 1).join('\n') });
  assert.strictEqual(printed.code, 2, printed.err);
  assert.match(printed.err, /FAILED: 1/);
  assert.doesNotMatch(printed.err, /no header for/, 'a short print has no headers: the names are not asked of it');
  const cut = after(r, './build.sh server-tests:AlphaTest 2>&1 | tail -5', { stdout: 'AlphaTest\n\t✓ SUCCESS: a\n' });
  assert.strictEqual(cut.code, 0, cut.err);
  assert.strictEqual(events(r).length, 1, 'only the judged run is logged');
});

test('the saved log is found from the command\'s own folder', (t) => {
  const r = app(t);
  fs.mkdirSync(path.join(r.dir, 'sub'));
  fs.writeFileSync(path.join(r.dir, 'sub', 'run.log'), LOG.failed.join('\n'));
  const x = after(r, RUN, { cwd: path.join(r.dir, 'sub') });
  assert.strictEqual(x.code, 2, x.err);
});

test('a command that is not a finished test run is left alone, and nothing is logged', (t) => {
  const r = app(t);
  fs.writeFileSync(path.join(r.dir, 'run.log'), LOG.failed.join('\n'));
  for ( const cmd of [ "grep -o 'server-tests:[A-Za-z,]*' CLAUDE.md > /tmp/list.txt", "cat > r.md <<'EOF'\n./build.sh server-tests:A > run.log\nEOF",
    '(nohup ./build.sh server-tests:A > run.log 2>&1 &); sleep 5', './build.sh -Jdemo > run.log 2>&1; echo server-tests:A', 'npm test' ] ) {
    const x = after(r, cmd);
    assert.strictEqual(x.code, 0, cmd + '\n' + x.err);
    assert.strictEqual(x.err, '', cmd);
  }
  assert.strictEqual(after(r, RUN, { background: true }).code, 0, 'a run in the background has not written its log yet');
  assert.deepStrictEqual(events(r), []);
});

test('a repo with no foam3 folder is left alone', (t) => {
  const r = app(t, { foam3: false });
  const x = after(r, RUN, { log: LOG.failed });
  assert.strictEqual(x.code, 0, x.err);
  assert.deepStrictEqual(events(r), []);
});
