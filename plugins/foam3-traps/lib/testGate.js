#!/usr/bin/env node
// testGate: fails a test run that only looks green. Run from the app's top folder.
//   node lib/testGate.js registry                       every test class is in its folder's pom.js and tests.jrl, and in
//                                                        a list file when the config names some (options.testLists)
//   node lib/testGate.js log <file> [names]              a build log: each asked-for test printed its header and a check,
//                                                        none "not run", none skipped, no class failed to build, and the
//                                                        report counts add up
//   node lib/testGate.js summary <file> [names] [label]  the same checks, told as a short summary for a person; logs one
//                                                        run-tests event
//   node lib/testGate.js run <command>                   prints the run's test names and its saved log (one line each),
//                                                        or nothing when the command is not a test run the gate can read
// names default to the server-tests:/client-tests: lists in the log's own command line. Exit 1 on any finding.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const repo = require('./repo.js');

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const listNames = (text) => ( text || '' ).split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
const TEST_CLASS = /extends:\s*['"]foam\.core\.test\.Test['"]/;

/** { findings, notes } for the repo at root: each test class is registered where the runner looks. */
function registry(root, config = repo.configOf(root)) {
  const findings = [], notes = [];
  const lists = config.options.testLists || [];
  if ( ! lists.length ) notes.push('no test lists named (options.testLists): only pom.js and tests.jrl are checked');
  const listed = new Set(lists.flatMap((f) => listNames(repo.read(path.join(root, f)))));
  // only tests the commit holds (tracked or staged): an untracked file is work in progress
  const held = tracked(root);
  const roots = repo.sourceRoots(config);
  roots.flatMap((r) => repo.walk(path.join(root, r))).filter((f) => /\/test\/\w+Test\.js$/.test(f) && ( ! held || held.has(f) )).forEach((f) => {
    const text = repo.read(f) || '';
    if ( ! TEST_CLASS.test(text) ) return;
    const name = path.basename(f, '.js'), dir = path.dirname(f), rel = path.relative(root, f), where = path.relative(root, dir);
    const word = new RegExp('\\b' + name + '\\b');
    const pkg = ( /\bpackage:\s*['"]([\w.]+)['"]/.exec(text) || [ 0, where.split(path.sep).slice(1).join('.') ] )[1];
    // the flags of an existing *Test entry (a pom's first entry may be a Java-only helper)
    const pomFlags = ( /name:\s*'\w*Test'\s*,\s*flags:\s*('[^']*')/.exec(repo.read(path.join(dir, 'pom.js')) || '') || [ 0, "'js&test|java&test'" ] )[1];
    if ( ! word.test(repo.read(path.join(dir, 'pom.js')) || '') ) findings.push(`${rel}: not in ${where}/pom.js. Add to its files list: { name: '${name}', flags: ${pomFlags} },`);
    if ( ! word.test(repo.read(path.join(dir, 'tests.jrl')) || '') ) findings.push(`${rel}: not in ${where}/tests.jrl (the runner prints "Test not run" and exits 0). Add the line: p({"class":"${pkg}.${name}","id":"${name}","description":"<what it checks>"})`);
    if ( lists.length && ! listed.has(name) ) findings.push(`${rel}: not in the test lists. Add the line "${name}" to one of: ${lists.join(', ')}`);
  });
  return { findings, notes };
}

function tracked(root) {
  try {
    const out = execFileSync('git', [ '-C', root, 'ls-files' ], { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ], maxBuffer: 1 << 28 });
    return new Set(out.split('\n').filter(Boolean).map((f) => path.join(root, f)));
  } catch (x) { return null; } // not a git folder: judge every file
}

// What a build log says: the report's counts, each failed check under its test (the report repeats them, grouped,
// after FAILED:), and the asked-for tests that never ran.
function parse(file, names, root) {
  const text = strip(repo.read(file) || '');
  if ( ! names.length ) names = ( text.match(/(?:server|client)-tests:([\w,]+)/g) || [] ).flatMap((m) => m.split(':')[1].split(','));
  const lines = text.split('\n');
  const notRun = ( text.match(/Test not run: \w+/g) || [] ).map((m) => m.split(': ')[1]);
  const noHeader = names.filter((n) => ! lines.some((l) => l.trim() === n));
  const passed = /PASSED:\s*(\d+)/.exec(text), failed = /FAILED:\s*(\d+)/.exec(text);
  const failures = [];
  const at = lines.findIndex((l) => /FAILED:\s*\d+/.test(l));
  if ( at >= 0 ) {
    let test = '';
    // a blank line inside the list (a message with a line break) does not end it; the build's own log lines do
    for ( let i = at + 1 ; i < lines.length && ! /^(Shutting down|\d{4}-\d\d-\d\dT|\[)/.test(lines[i]) ; i++ ) {
      const m = /FAILURE:\s*(.*)$/.exec(lines[i]);
      if ( m ) failures.push({ test, message: m[1].trim() }); else if ( /^\w+$/.test(lines[i].trim()) ) test = lines[i].trim();
    }
  }
  return { text, lines, names, notRun, noHeader, failures, silent: silentNames(lines, names, root),
    passed: passed ? +passed[1] : null, failed: failed ? +failed[1] : null };
}

// The test classes whose runner row sets onlyReportFailed, read from every tests.jrl under the source roots.
function reportsOnlyFailures(root) {
  const quiet = new Set();
  if ( ! root ) return quiet;
  repo.sourceRoots(repo.configOf(root)).flatMap((r) => repo.walk(path.join(root, r))).filter((f) => /\/tests\.jrl$/.test(f)).forEach((f) => {
    ( repo.read(f) || '' ).split('\n').filter((l) => /"onlyReportFailed":\s*true/.test(l)).forEach((l) => {
      const id = /"id":"(\w+)"/.exec(l);
      if ( id ) quiet.add(id[1]);
    });
  });
  return quiet;
}

// Names whose header is missing, or is followed by no check line before the next header: they did not run.
// foam3 prints a header for every asked-for class after a stall, with nothing under the ones it never reached.
function silentNames(lines, names, root) {
  const end = lines.findIndex((l) => /^TEST REPORT/.test(l));
  const body = end >= 0 ? lines.slice(0, end) : lines;
  // a class set to onlyReportFailed prints no line for a check that passed: a finished run without a stall counts it as run
  const stalled = lines.some((l) => /made no progress for \d+ seconds/.test(l));
  const quietOk = end >= 0 && ! stalled ? reportsOnlyFailures(root) : new Set();
  const heads = names.map((n) => body.findIndex((l) => l.trim() === n)).filter((i) => i >= 0).sort((a, b) => a - b);
  return names.filter((n) => {
    const i = body.findIndex((l) => l.trim() === n);
    if ( i < 0 ) return true;
    if ( quietOk.has(n) ) return false;
    const next = heads.find((h) => h > i);
    return ! body.slice(i + 1, next === undefined ? body.length : next).some((l) => /^\W*(SUCCESS|FAILURE):/.test(l));
  });
}

/** { r, findings } for one build log. */
function log(file, names, root) {
  const findings = [], say = (s) => findings.push(s);
  const r = parse(file, names, root);
  if ( ! r.text ) { say(`${file}: empty or missing log`); return { r, findings }; }
  ( r.text.match(/Test not run: \w+[^\n]*/g) || [] ).forEach((m) => say(`${file}: ${m.trim()}`));
  r.noHeader.forEach((n) => say(`${file}: no header for ${n}: it did not run`));
  r.silent.filter((n) => ! r.noHeader.includes(n)).forEach((n) => say(`${file}: no header for ${n}: it reported no check, so it did not run`));
  r.lines.forEach((l, i) => {
    // a check's own message ("SUCCESS: empty lines skipped") is not a skipped test; FAILED: counts failures
    const check = /^\W*(SUCCESS|FAILURE):/.test(l);
    if ( ! check && /\bSKIPPED\b|\bskipped\b.*test/i.test(l) && ! /Replay|Journal/.test(l) ) say(`${file}:${i + 1}: a test was skipped: ${l.trim().slice(0, 140)}`);
    if ( /Class constant conflict/.test(l) ) say(`${file}:${i + 1}: an app class failed to build: ${l.trim().slice(0, 160)}`);
    if ( /made no progress for \d+ seconds/.test(l) ) say(`${file}:${i + 1}: client run stalled (another server on the test port?)`);
  });
  if ( r.passed === null ) say(`${file}: no TEST REPORT: the run did not finish`);
  else if ( r.failed > 0 ) say(`${file}: FAILED: ${r.failed}`);
  else if ( r.passed === 0 ) say(`${file}: PASSED: 0: nothing ran`);
  return { r, findings };
}

// A short plain summary of one run for a person; the lines to print and the gate's findings.
const SHOWN = 5;   // failed checks printed on screen; a longer list goes to <log>.failed.txt
function summary(file, names, label, root) {
  const { r, findings } = log(file, names, root);
  const missing = [ ...new Set(r.notRun.concat(r.noHeader, r.silent)) ];
  const out = [];
  const ran = r.names.length ? `${r.names.length - missing.length} of ${r.names.length} ran` : 'ran';
  out.push(`${label}: ${ran}. Checks: ${r.passed === null ? '?' : r.passed} passed, ${r.failed === null ? '?' : r.failed} failed.`);
  const stalled = r.lines.some((l) => /made no progress for \d+ seconds/.test(l));
  const stallAt = r.names.findIndex((n) => missing.includes(n));
  // the class that hung may have reported checks before it hung, so the stall is at this class or the one before it
  if ( stalled && stallAt >= 0 ) out.push(`STALLED at or just before ${r.names[stallAt]}: it and ${r.names.length - stallAt - 1} classes after it reported no check`);
  const shown = (f) => `  - ${f.test || '(test unknown)'}: "${f.message.slice(0, 160)}"`;
  if ( r.failures.length > SHOWN ) {
    const list = `${file}.failed.txt`;
    fs.writeFileSync(list, r.failures.map((f) => `${f.test || '(test unknown)'}: ${f.message}`).join('\n') + '\n');
    out.push(`Failed: ${r.failed} checks (the report lists ${r.failures.length}). All of them: ${list}`);
    r.failures.slice(0, 3).forEach((f) => out.push(shown(f)));
  } else if ( r.failures.length ) {
    out.push('Failed:');
    r.failures.forEach((f) => out.push(shown(f)));
  } else if ( r.failed > 0 ) out.push(`Failed: ${r.failed} checks (see the log)`);
  out.push(missing.length ? 'Not run:' : 'Not run: (none)');
  missing.forEach((n) => out.push(`  - ${n}`));
  // the gate's other findings: a stalled run, a skipped test, a class that failed to build, no report
  const other = findings.filter((f) => ! /Test not run|no header for|FAILED: \d/.test(f));
  if ( other.length ) { out.push('Other problems:'); other.forEach((f) => out.push('  - ' + f.replace(file + ':', 'line '))); }
  out.push(`Full log: ${file}`);
  out.push(findings.length ? 'Result: NOT GREEN' : 'Result: green');
  return { lines: out, findings };
}

// One run-tests event per summary; from the 4th red run in a row of the same tests in this worktree, a hint.
const STREAK_AT = 4;
function record(root, names, label, findings) {
  const head = `${label}: ${names.join(',')}`;
  repo.logEvent(root, { hook: 'run-tests', result: findings.length ? 'blocked' : 'pass', detail: `${head}\n${findings.join('\n')}`, rules: {} });
  const dir = repo.agentChecksDir(root);
  const n = dir ? require(path.join(dir, 'lib', 'events.js')).redStreak(head) : 0;
  if ( n < STREAK_AT ) return [];
  repo.logEvent(root, { hook: 'red-streak', result: 'advised', detail: `${head} streak=${n}`, rules: {} });
  return [ `Hint: this is red run ${n} in a row for these tests. Stop re-running. In order:`,
    "  1. Read the failing check's own message above, not just the count.",
    '  2. Run that one test alone once, to rule out a stale test server.',
    '  3. Still red: hand it to a reviewer (the foam3-traps:foam3-reviewer agent) with the log path.' ];
}

// Only a build.sh with a test list in the command itself is a run: a command that saves a list to a file, a heredoc
// that writes a script, or a wrapper script is not one.
function testRun(cmd) {
  cmd = cmd.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, '');
  const seg = cmd.split(/;|&&|\|\||\n/).find((s) => /(^|[\s/])build\.sh\b[^|]*\b(server|client)-tests:/.test(s));
  // started in the background: the log is still being written
  if ( ! seg || /&\s*\)*\s*$/.test(seg) || /\bnohup\b/.test(seg) ) return null;
  const names = ( seg.match(/(?:server|client)-tests:[\w,]+/g) || [] ).map((m) => m.split(':')[1]);
  const logFile = /(?:>>?|tee(?:\s+-a)?)\s*([^\s|;&>]+\.(?:log|txt|out))/.exec(seg);
  return { names: names.join(','), log: logFile ? logFile[1] : '' };
}

function topOf(cwd) {
  try { return execFileSync('git', [ 'rev-parse', '--show-toplevel' ], { cwd, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
  catch (x) { return null; }
}

function main([ mode, ...rest ]) {
  const root = topOf(process.cwd());
  const names = ( rest[1] || '' ).split(',').filter(Boolean);
  let findings;
  if ( mode === 'registry' ) {
    const r = registry(root || process.cwd());
    r.notes.forEach((n) => console.log('[testGate] ' + n));
    findings = r.findings;
  } else if ( mode === 'log' ) findings = log(rest[0], names, root).findings;
  else if ( mode === 'run' ) { const r = testRun(rest.join(' ')); if ( r ) console.log('run\n' + r.names + '\n' + r.log); return 0; }
  else if ( mode === 'summary' ) {
    const label = rest[2] || 'Tests';
    const s = summary(rest[0], names, label, root);
    console.log(s.lines.join('\n'));
    if ( root ) record(root, names, label, s.findings).forEach((l) => console.log(l));
    return s.findings.length ? 1 : 0;
  } else { console.error('usage: testGate.js registry | log <file> [Name,Name] | summary <file> [Name,Name] [label] | run <command>'); return 2; }
  findings.forEach((f) => console.log('[testGate] ' + f));
  console.log(`[testGate] ${findings.length} findings`);
  return findings.length ? 1 : 0;
}

module.exports = { registry, parse, log, summary, testRun };

if ( require.main === module ) process.exitCode = main(process.argv.slice(2));
