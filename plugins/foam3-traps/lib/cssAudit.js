// The CSS audit: rule rows from the repo's own file (options.cssRules) checked against the css: blocks of its .js
// files, parsed with foam3's CSS parser (foam.u2.parse.CSSParser). The engine ships no rows.
//
// A row: { id, where: 'declaration' | 'selector' | 'block', match, allow?, outside?, requires?, advice, level? }
//   declaration  a declaration whose property matches `match` fails when a value part is not in `allow`
//                (token, var, percent, literal, or keyword:<regexp>)
//   selector     a rule whose selector list matches `match`
//   block        a rule whose every declaration's property matches `match` and that holds each `requires` entry
//                (<property regexp> or <property regexp>=<value regexp>)
//   outside      a path prefix where the row does not apply
//   level        'warn' reports without blocking; anything else blocks
// The rows file is a .jrl of p({ ... }) lines (JSON inside; a "class" key is ignored), or a .js/.json module that
// exports the rows. A finding is left out with /* lint-ok: <rule> <why> */ on its line or the line above.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const repo = require('./repo.js');

function loadRules(file) {
  if ( ! /\.jrl$/.test(file) ) { delete require.cache[require.resolve(file)]; return require(file).map(rowOf); }
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.startsWith('p(')).map((line, i) => {
    try { return rowOf(JSON.parse(line.trim().replace(/^p\(/, '').replace(/\)$/, ''))); }
    catch (x) { throw new Error(`${file}: row ${i + 1} is not JSON: ${x.message}`); }
  });
}
const rowOf = (r) => ( { id: r.id, where: r.where, match: r.match, allow: r.allow || [], outside: r.outside, requires: r.requires || [], advice: r.advice, level: r.level } );

// foam3 in this process, loaded once per foam3 folder. foam3 prints notes while loading: silenced.
const loaded = new Map();
function loadFoam(foam3) {
  if ( loaded.has(foam3) ) return loaded.get(foam3);
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  console.log = console.info = console.warn = console.error = console.debug = () => {};
  try {
    for ( const name of [ 'localStorage', 'location' ] ) {
      if ( ! ( name in globalThis ) ) globalThis[name] = name === 'location' ? { origin: '', href: '' } : {};
    }
    require(path.join(foam3, 'src', 'foam_node.js'));
    globalThis.foam.cwd = foam3;
    globalThis.foam.flags.node = true;
    require(path.join(foam3, 'pom.js'));
  } finally {
    Object.assign(console, saved);
  }
  loaded.set(foam3, globalThis.foam);
  return globalThis.foam;
}

// COPIED FROM FOAM3 src/foam/core/theme/test/CSSAuditTest.js:221-323 (isQuote, readLiteral, keyAt, extractCSS),
// in JS: the same walk as foam3's own CSS audit test, so both read the same blocks. Paid back when foam3 ships the
// walk as a JS function this engine can call.
// Every css: template and foam.u2.CSS.create({ code: ... }) in a .js file, as { css, firstLine }. Comments and other
// strings are passed over, so a css: in prose is not read.
function extractCss(js) {
  const out = [];
  let i = 0;
  while ( i < js.length ) {
    if ( js.startsWith('//', i) ) { i = endOf(js.indexOf('\n', i), js); continue; }
    if ( js.startsWith('/*', i) ) { const j = js.indexOf('*/', i + 2); i = j < 0 ? js.length : j + 2; continue; }
    if ( isQuote(js[i]) ) { const lit = readLiteral(js, i); i = lit ? lit.end : i + 1; continue; }
    const key = keyAt(js, i, 'css') ? 'css' : keyAt(js, i, 'code') ? 'code' : null;
    if ( ! key ) { i++; continue; }
    const m = /^[ \t]*:\s*/.exec(js.slice(i + key.length));
    const j = i + key.length + ( m ? m[0].length : 0 );
    // code: holds a script everywhere but in the foam.u2.CSS axiom
    const isCss = key === 'css' || js.slice(Math.max(0, i - 80), i).includes('foam.u2.CSS.create');
    const lit = m && isCss && isQuote(js[j]) ? readLiteral(js, j) : null;
    if ( lit ) out.push({ css: lit.text, firstLine: lineAt(js, j + 1) });
    i = lit ? lit.end : i + key.length;
  }
  return out;
}

const endOf = (j, s) => j < 0 ? s.length : j;
const isQuote = (c) => c === '"' || c === "'" || c === '`';
const keyAt = (s, i, key) => s.startsWith(key, i) && ( i === 0 || ! /[\w$]/.test(s[i - 1]) );
const lineAt = (s, offset) => s.slice(0, offset).split('\n').length;

// The literal opening at i as { text, end }, or null when it never closes (an apostrophe in prose). The text keeps
// the source's length so offsets still map to lines: escapes and ${...} become spaces. A unit glued to an expression
// (${x}px) is blanked too: it belongs to a value only the running code knows.
function readLiteral(s, i) {
  const q = s[i];
  let text = '', j = i + 1;
  while ( j < s.length ) {
    const c = s[j];
    if ( c === '\\' ) { text += '  '; j += 2; continue; }
    if ( q === '`' && c === '$' && s[j + 1] === '{' ) {
      let k = j + 2, depth = 1;
      while ( k < s.length && depth > 0 ) { if ( s[k] === '{' ) depth++; else if ( s[k] === '}' ) depth--; k++; }
      while ( k < s.length && /[a-z%]/i.test(s[k]) ) k++;
      text += s.slice(j, k).replace(/[^\n]/g, ' ');
      j = k;
      continue;
    }
    if ( c === q ) return { text, end: j + 1 };
    if ( q !== '`' && c === '\n' ) return null;
    text += c;
    j++;
  }
  return null;
}

// A number with no unit: the JS grammar gives '' and the Java one may give null; both mean none.
const unitless = (node) => ( node.unit || '' ) === '';

// What a value part is, in the words a row's allow list uses.
function kindOf(node) {
  if ( node.kind === 'token' ) return 'token';
  if ( node.kind === 'function' && node.name.toLowerCase() === 'var' ) return 'var';
  if ( node.kind === 'number' && node.unit === '%' ) return 'percent';
  if ( node.kind === 'ident' || ( node.kind === 'number' && unitless(node) ) ) return 'keyword:' + node.raw;
  return 'literal';
}

// An error node is judged, as a literal: a value the parser cannot read must fail and name its text, not pass.
const UNJUDGED = new Set([ 'comment', 'important', 'placeholder', 'url', 'operator', 'delim' ]);

// The value parts a row judges: inside a function or ( ) its parts are judged, except var(), which is whole. A bare
// number inside a function is a factor or a colour channel (calc($gap * 2), rgba(0,0,0,.2)), not a size.
function leaves(nodes, inFunction = false) {
  return ( nodes || [] ).flatMap((n) => {
    if ( UNJUDGED.has(n.kind) ) return [];
    if ( n.kind === 'function' && kindOf(n) !== 'var' ) return leaves(n.args, true);
    if ( n.kind === 'paren' ) return leaves(n.components, inFunction);
    if ( inFunction && n.kind === 'number' && unitless(n) ) return [];
    return [ n ];
  });
}

const allowed = (allow, kind) => allow.some((a) => a.startsWith('keyword:') ?
  kind.startsWith('keyword:') && new RegExp('^(?:' + a.slice(8) + ')$').test(kind.slice(8)) : a === kind);

// Only this rule's own declarations count: nested rules are walked on their own.
function blockFires(rule, node) {
  const decls = ( node.children || [] ).filter((c) => c.kind === 'declaration');
  const name = (d) => d.property.name.toLowerCase();
  if ( ! decls.length || decls.some((d) => d.custom || ! new RegExp(rule.match).test(name(d))) ) return false;
  return rule.requires.every((req) => {
    const eq = req.indexOf('=');
    const prop = new RegExp(eq < 0 ? req : req.slice(0, eq)), value = eq < 0 ? null : new RegExp(req.slice(eq + 1));
    return decls.some((d) => prop.test(name(d)) && ( ! value || value.test(d.value.raw.trim()) ));
  });
}

/** An audit that parses with the foam3 at `foam3` (an absolute folder). */
function auditor(foam3) {
  const parser = () => loadFoam(foam3).lookup('foam.u2.parse.CSSParser').create();

  function audit(cssText, firstLine, filePath, rules) {
    const P = parser(), tree = P.parse(cssText), out = [];
    const lineOf = (node) => firstLine + cssText.slice(0, node.start).split('\n').length - 1;
    const finding = (rule, node, text) => ( { rule: rule.id, level: rule.level, file: filePath, line: lineOf(node), text, advice: rule.advice } );
    const applies = rules.filter((r) => ! r.outside || ! filePath.startsWith(r.outside));
    P.walk(tree, (n) => {
      if ( n.kind === 'declaration' && ! n.custom ) {
        for ( const r of applies.filter((r) => r.where === 'declaration' && new RegExp(r.match).test(n.property.name.toLowerCase())) )
          if ( leaves(n.value.components).some((leaf) => ! allowed(r.allow, kindOf(leaf))) ) out.push(finding(r, n, n.raw.endsWith(';') ? n.raw.slice(0, -1) : n.raw));
      }
      if ( n.kind === 'rule' ) {
        const selectors = n.selectors.map((s) => s.raw).join(', ');
        for ( const r of applies.filter((r) => r.where === 'selector' && new RegExp(r.match).test(selectors)) ) out.push(finding(r, n, selectors));
        for ( const r of applies.filter((r) => r.where === 'block' && blockFires(r, n)) ) out.push(finding(r, n, selectors));
      }
    });
    return out;
  }

  // Inside css: an opt-out is written /* lint-ok: <rule> <why> */: a // there is CSS text. The rule name must end
  // there (lint-ok: size-roundx does not cover size-round).
  function auditFile(filePath, jsText, rules) {
    const lines = jsText.split('\n');
    const okFor = (rule) => new RegExp('lint-ok: ' + rule.replace(/[^\w-]/g, '\\$&') + '(?=\\s|\\*/|$)');
    const suppressed = (f) => [ f.line - 1, f.line - 2 ].some((i) => okFor(f.rule).test(lines[i] || ''));
    return extractCss(jsText).flatMap((b) => audit(b.css, b.firstLine, filePath, rules)).filter((f) => ! suppressed(f));
  }

  return { parser, auditFile };
}

const format = (f) => `${f.file}:${f.line}: ${f.rule}: ${f.advice}\n  ${f.text}`;

/**
 * The pack's file row: the audit on the lines a change adds. A changed line blocks only for a finding the file did
 * not have before: per (rule, text), the count now must be above the count at the base. Off with no rows file, and
 * skipped with no foam3.
 */
function cssAuditRow({ files }) {
  return { id: 'css-audit', why: 'the CSS audit',
    check(f, text, ctx) {
      if ( ! ctx.options.cssRules || ! files(f, ctx) ) return false;
      const setup = ctx.memo('css-audit', () => {
        const foam3 = repo.foam3Dir(ctx.root, ctx.options);
        return foam3 && { audit: auditor(foam3), rules: loadRules(path.resolve(ctx.root, ctx.options.cssRules)) };
      });
      if ( ! setup ) return false;
      const at = new Set(ctx.added.filter((a) => a.file === f).map((a) => a.line));
      const key = (x) => x.rule + '\u0000' + x.text.trim();
      const counts = (found) => found.reduce((m, x) => m.set(key(x), ( m.get(key(x)) || 0 ) + 1), new Map());
      const found = setup.audit.auditFile(f, text, setup.rules);
      const base = ctx.readOld(f);
      const before = counts(base == null ? [] : setup.audit.auditFile(f, base, setup.rules)), now = counts(found);
      const fresh = found.filter((x) => at.has(x.line) && now.get(key(x)) > ( before.get(key(x)) || 0 ));
      return fresh.length ? fresh.map((x) => ( { line: x.line, id: x.rule, warn: x.level === 'warn', why: x.advice, text: x.text } )) : false;
    } };
}

module.exports = { loadRules, extractCss, kindOf, auditor, format, cssAuditRow };
