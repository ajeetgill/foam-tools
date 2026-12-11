// Two rules that contradict each other: the model lets a person do something the server refuses, or asks for a
// value the server fills. The class-lint commit check runs scanTree as its rule `model-server-clash`.
//
// A source scan (no foam3 build needed). A model property is "editable" when it has no updateVisibility RO or HIDDEN.
// Two clashes:
//   filled-but-required  an editable property with required / requiredWhen that a DAO decorator of the same model
//                        sets itself (`.setName(` in a decorator's javaCode): the form asks for what the server writes.
//   changed-but-refused  an editable property that a decorator compares old against new and then throws on
//                        (`!SafetyUtil.equals(a.getName(), b.getName())` and a `throw` within 4 lines): the form lets a
//                        person change what the server refuses to change.
// The fix is `updateVisibility: 'RO'` (the server check stays). The decorator is matched to the model by its
// javaImports (the model's id, or its package with `.*`). Only the file's own properties are read, not inherited ones.
// A line that is right on purpose carries `// lint-ok: model-server-clash <why>` (on the property's line, the decorator
// line, or the line above either).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SKIP = [ /(^|\/)test\//, /Test\.js$/, /(^|\/)node_modules\// ];
const LINT_OK = /lint-ok:\s*model-server-clash/;

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// The text of the `{ ... }` that starts at text[open], balanced; strings and comments are not read for braces.
function balanced(text, open) {
  let depth = 0, q = null;
  for ( let i = open ; i < text.length ; i++ ) {
    const c = text[i];
    if ( q ) { if ( c === '\\' ) i++; else if ( c === q ) q = null; continue; }
    if ( c === '/' && text[i + 1] === '/' ) { while ( i < text.length && text[i] !== '\n' ) i++; continue; }
    if ( c === "'" || c === '"' || c === '`' ) { q = c; continue; }
    if ( c === '{' ) depth++;
    else if ( c === '}' && --depth === 0 ) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

// A property's own text without the objects and functions nested in it (their `name:` is not the property's).
function flat(body) { let prev; do { prev = body; body = body.replace(/\{[^{}]*\}/g, ''); } while ( body !== prev ); return body; }

// The model a file declares: { id, props: [ { name, line, editable, required } ] }, or null.
function modelOf(text) {
  const pkg = /\bpackage:\s*'([^']+)'/.exec(text), name = /\bname:\s*'([A-Z]\w*)'/.exec(text);
  const section = /\bproperties:\s*\[/.exec(text);
  if ( ! pkg || ! name || ! section ) return null;
  const props = [];
  let i = section.index + section[0].length, depth = 1;
  for ( ; i < text.length && depth > 0 ; i++ ) {
    const c = text[i];
    if ( c === '{' ) {
      const body = balanced(text, i);
      const own = /\bname:\s*'(\w+)'/.exec(flat(body.slice(1, -1)));
      if ( own ) props.push({
        name: own[1],
        line: lineOf(text, i),
        editable: ! /\bupdateVisibility:\s*'(?:RO|HIDDEN)'/.test(body) && ! /\bvisibility:\s*'(?:RO|HIDDEN)'/.test(body),
        required: /\brequired(?:When)?\s*:/.test(body) && ! /\brequired:\s*false/.test(body)
      });
      i += body.length - 1;
    } else if ( c === '[' ) depth++;
    else if ( c === ']' ) depth--;
  }
  return { id: pkg[1] + '.' + name[1], pkg: pkg[1], name: name[1], props, lines: text.split('\n') };
}

function importsModel(decoratorText, model) {
  return decoratorText.includes("'" + model.id + "'") || decoratorText.includes("'" + model.pkg + ".*'");
}

const okNear = (lines, i) => LINT_OK.test(lines[i]) || ( i > 0 && LINT_OK.test(lines[i - 1]) );

// Is line i `if ( <old.getX() differs from new.getX()> ) throw`: the stored row `old` was found by the other receiver's
// id (the same row, before and after), and the compare is the whole condition (a null check aside), so every change
// is refused. A refusal that depends on something else (`moving && hasIssues(...)`) is a rule about when, not a clash.
function refusesChange(text, lines, i, line, a, b) {
  const found = (old, sent) => new RegExp('\\b' + old + '\\s*=[^;]*\\bfind\\w*\\([^;]*\\b' + sent + '\\.getId\\(\\)').test(text);
  if ( ! ( found(a, b) || found(b, a) ) ) return false;
  const shape = /\bif\s*\((.*)\)\s*(?:throw\b|$)/.exec(line);
  if ( ! shape || ! /!\s*(?:SafetyUtil\.)?equals\(|!=|![\w.]+\.equals\(/.test(shape[1]) ) return false;
  if ( ! /\bthrow\b/.test(line) && ! /\bthrow\b/.test(lines[i + 1] || '') ) return false;
  const rest = shape[1].replace(/\w+\s*(?:!=|==)\s*null/g, '').split(/&&|\|\|/).map((c) => c.trim()).filter(Boolean);
  return rest.length === 1;
}

// Findings for one model and one decorator.
function clashes(modelFile, model, decoFile, decoText) {
  const found = [];
  const lines = decoText.split('\n');
  model.props.filter((p) => p.editable).forEach((p) => {
    const getter = 'get' + cap(p.name) + '\\(\\)';
    const setRe = new RegExp('(\\w+)\\.set' + cap(p.name) + '\\(');
    const twoGets = new RegExp('(\\w+)\\.' + getter + '[\\s\\S]{0,60}?(\\w+)\\.' + getter);
    lines.forEach((line, i) => {
      if ( /^\s*(\/\/|\*)/.test(line) ) return;
      const isModel = (v) => new RegExp('\\b' + model.name + '\\s+' + v + '\\b').test(decoText);
      // the row put_ was handed: declared from `obj`, or a parameter of the method
      const incoming = (v) => new RegExp('\\b' + model.name + '\\s+' + v + '\\s*=[^;]*\\bobj\\b').test(decoText)
        || new RegExp('\\b' + model.name + '\\s+' + v + '\\s*[\'"]').test(decoText);
      const setter = setRe.exec(line);
      if ( p.required && setter && incoming(setter[1]) && ! okNear(lines, i) ) {
        found.push({ file: decoFile, line: i + 1, model: model.id, prop: p.name, kind: 'filled-but-required', modelFile, modelLine: p.line });
      }
      const m = twoGets.exec(line);
      if ( m && m[1] !== m[2] && isModel(m[1]) && isModel(m[2]) && refusesChange(decoText, lines, i, line, m[1], m[2]) && ! okNear(lines, i) ) {
        found.push({ file: decoFile, line: i + 1, model: model.id, prop: p.name, kind: 'changed-but-refused', modelFile, modelLine: p.line });
      }
    });
  });
  return found.filter((f) => ! modelLineOk(f, model));
}

const readText = (f) => fs.readFileSync(f, 'utf8');
const modelLineOk = (f, model) => okNear(model.lines, f.modelLine - 1);

// The tracked .js files under the source roots (default src).
function trackedFiles(root, roots = [ 'src' ]) {
  const out = execFileSync('git', [ 'ls-files', '-z', '--', ...roots ], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter((f) => /\.js$/.test(f) && ! SKIP.some((re) => re.test(f)));
}

// files: { 'path.js': text } -> findings. The decorators are the files with a put_ method and Java code.
function scanFiles(files) {
  const names = Object.keys(files);
  const models = names.map((f) => ({ f, m: modelOf(files[f]) })).filter((x) => x.m && x.m.props.length);
  const decorators = names.filter((f) => /\/dao\//.test(f) && /\bput_\b/.test(files[f]) && /\bjavaCode\b/.test(files[f]));
  const found = [];
  decorators.forEach((d) => models.forEach(({ f, m }) => {
    if ( f !== d && importsModel(files[d], m) ) found.push(...clashes(f, m, d, files[d]));
  }));
  return found;
}

function scanTree(root, roots) {
  const files = {};
  trackedFiles(root, roots).forEach((f) => { try { files[f] = readText(path.join(root, f)); } catch (x) { /* deleted, not yet staged */ } });
  return scanFiles(files);
}

function format(f) {
  const why = f.kind === 'filled-but-required'
    ? 'the server sets ' + f.prop + ' but the form of ' + f.model + ' asks for it (' + f.modelFile + ':' + f.modelLine + ')'
    : 'the server refuses a change of ' + f.prop + ' but the form of ' + f.model + ' lets a person make one (' + f.modelFile + ':' + f.modelLine + ')';
  return f.file + ':' + f.line + ': model-server-clash: ' + why + '; make it updateVisibility RO or drop the server rule';
}

module.exports = { modelOf, scanFiles, scanTree, format };

if ( require.main === module ) {
  const found = scanTree(process.cwd(), require('./repo.js').sourceRoots(require('./repo.js').configOf(process.cwd())));
  found.forEach((f) => console.log('[model-server-clash] ' + format(f)));
  console.log('[model-server-clash] ' + found.length + ' findings');
  process.exitCode = found.length ? 1 : 0;
}
