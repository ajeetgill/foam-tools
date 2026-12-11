#!/usr/bin/env node
// The class lint: foam3's own build tool (pmake) loads every model of the app, and FoamTrapLintMaker checks the
// classes themselves for traps a build only shows by failing or stalling (constant-clash, element-shadow, java-xy,
// build-failed). Modelled on foam3/tools/lintGrammars.js.
//   node lib/classLint.js     from the app's top folder (it needs <foam3>/tools/pmake.js and a pom.js); exit 1 on a finding
// A finding names the class's file and the line of the axiom, the rule, and the fix. A line that is right on purpose
// carries `// lint-ok: <rule> <why>` (on that line or the line above).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const repo = require('./repo.js');
const contradictions = require('./contradictions.js');

const FIX = {
  'constant-clash': 'Two axioms install one class constant and foam3 fails to build the class: rename one of them',
  'element-shadow': 'foam3 calls the Element member of that name on every view: rename yours',
  'java-xy': 'getX()/getY() clash with ContextAware.getX() in the Java class: rename the property',
  'build-failed': 'the class does not build: run the build for the full error'
};

// In the child: load every model with pmake and print the maker's rows.
function printRows() {
  process.on('unhandledRejection', () => {});
  process.on('uncaughtException', (e) => {
    // web-only code can touch document or window while loading under node: not a class problem
    if ( e && e.message && ( e.message.includes('document') || e.message.includes('window') ) ) return;
    throw e;
  });
  console.log = console.warn = console.error = console.info = () => {};
  Object.assign(globalThis, { SILENT: true, VERBOSE: false, DRY_RUN: false, HELP: false, NOP: '' });
  const root = process.cwd(), foam3 = process.env.TRAP_FOAM3 || 'foam3';
  const pmake = require(path.join(root, foam3, 'tools', 'pmake'));
  const buildlib = require(path.join(root, foam3, 'tools', 'buildlib'));
  // pmake looks for the maker in <foam3>/tools/<path> and then in <cwd>/<path>: a path from the app's folder
  pmake.bind(buildlib, '-makers=FoamTrapLint -path=' + path.relative(root, __dirname) + '/ -pom=' + path.join(root, 'pom'))();
}

/** { findings: [{ file, line, rule, text }], checked } for the app at root; foam3 must be there. */
function lint(root, options = {}) {
  const env = { ...process.env, TRAP_PREFIX: options.classPrefix || '', TRAP_FOAM3: repo.foam3Name(options) };
  const x = spawnSync(process.execPath, [ __filename, '--rows' ], { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 26 });
  const out = x.stdout || '';
  const checked = /^\[class-lint\] (\d+) classes checked/m.exec(out);
  if ( ! checked ) return { findings: [ { file: '', line: 0, rule: 'build-failed', text: 'the class lint did not finish: ' + ( x.stderr || out ).trim().split('\n').slice(-3).join(' ') } ], checked: 0 };
  const findings = out.split('\n').filter((l) => l.startsWith('[class-lint-row]\t')).map((l) => {
    const [ , id, rule, detail, file, names ] = l.split('\t');
    return { file, line: file ? lineOf(root, file, names.split(',').filter(Boolean)) : 0, rule, text: id + ': ' + detail };
  }).filter((f) => ! optedOut(root, f));
  return { findings, checked: +checked[1] };
}

// The first line that names one of the axioms: `name: 'X'` first, then any quoted 'X'.
function lineOf(root, file, names) {
  const lines = ( repo.read(path.join(root, file)) || '' ).split('\n');
  for ( const re of [ (n) => new RegExp("name:\\s*['\"]" + n + "['\"]"), (n) => new RegExp("['\"]" + n + "['\"]") ] ) {
    for ( const n of names ) {
      const i = lines.findIndex((l) => re(n).test(l));
      if ( i >= 0 ) return i + 1;
    }
  }
  return 0;
}

function optedOut(root, f) {
  if ( ! f.line ) return false;
  const lines = ( repo.read(path.join(root, f.file)) || '' ).split('\n');
  const ok = new RegExp('lint-ok:\\s*' + f.rule + '[ \\t]+[A-Za-z0-9]');
  return ok.test(lines[f.line - 1] || '') || ok.test(lines[f.line - 2] || '');
}

const format = (f) => `${f.file ? f.file + ( f.line ? ':' + f.line : '' ) + ': ' : ''}${f.rule}: ${f.text}. ${FIX[f.rule] || ''}`.trim();

const hasFoam3 = (root, options) => fs.existsSync(path.join(root, repo.foam3Name(options), 'tools', 'pmake.js'));
// pmake starts from the app's pom.js: without one there is nothing to build
const hasPom = (root) => fs.existsSync(path.join(root, 'pom.js'));

/** The class-lint commit check: the class lint when foam3 is here, and the model-server-clash scan always. */
function check(root, config) {
  const lines = [], notes = [];
  if ( ! hasFoam3(root, config.options) ) notes.push('class lint skipped: no foam3 here');
  else if ( ! hasPom(root) ) notes.push('class lint skipped: no pom.js in the top folder');
  else lines.push(...lint(root, config.options).findings.map(format));
  lines.push(...contradictions.scanTree(root, repo.sourceRoots(config)).map(contradictions.format));
  return lines.length ? { ok: false, text: lines.join('\n') } : { ok: true, text: notes.join('\n') };
}

// The program in command position (after the start, ; & | or "("), not a word inside another command.
const BUILD = /(^|[;&|(])\s*(?:[A-Za-z_]+=\S*\s+)*(?:(?:bash|sh)\s+)?(?:\S*\/)?build\.sh(\s|$)/;

/** The hint before a build: advice when the uncommitted .js changes hold a class trap, else ''. */
function beforeBuild(input, root, config) {
  const cmd = ( input.tool_input || {} ).command || '';
  // foam3's own build is not the app's code
  if ( ! BUILD.test(cmd) || /\bcd\s+\S*foam3\b/.test(cmd) || /--(?:help|install)\b/.test(cmd) || ! hasFoam3(root, config.options) || ! hasPom(root) ) return '';
  let changed = '';
  try { changed = execFileSync('git', [ 'status', '--porcelain', '--', '*.js' ], { cwd: root, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }); } catch (x) { return ''; }
  if ( ! changed.trim() ) return '';
  const found = lint(root, config.options).findings;
  return found.length ? 'Before this build: the class lint finds foam3 traps that will break it (the build itself may only stall). Fix these first:\n' + found.map(format).join('\n') : '';
}

module.exports = { lint, check, beforeBuild, format };

if ( require.main === module ) {
  if ( process.argv[2] === '--rows' ) printRows();
  else {
    const root = process.cwd(), config = repo.configOf(root);
    const r = lint(root, config.options);
    r.findings.forEach((f) => console.log('[class-lint] ' + format(f)));
    console.log(`[class-lint] ${r.checked} classes checked, ${r.findings.length} findings`);
    process.exitCode = r.findings.length ? 1 : 0;
  }
}
