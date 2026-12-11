// The CSS audit engine with made-up rule rows (fixtures/css/rules.jrl): first on its own over the fixtures, then as
// the foam3 pack's css-audit row over a change. It parses with foam3's own CSS parser, so it needs FOAM3_DIR.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { repo, caught, FOAM3, NEEDS_FOAM3 } = require('./support.js');
const css = require('../lib/cssAudit.js');

const FIX = path.join(__dirname, 'fixtures', 'css');
const RULES = path.join(FIX, 'rules.jrl');
const read = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const brief = (found) => found.map((f) => `${f.line} ${f.rule}${f.level === 'warn' ? ' (warn)' : ''}: ${f.text}`);

test('the rule rows load from a .jrl file of p({...}) lines, and from a module', (t) => {
  const rules = css.loadRules(RULES);
  assert.deepStrictEqual(rules.map((r) => r.id), [ 'size-text', 'size-round', 'size-layer', 'size-gap', 'size-shadow', 'own-part', 'flex-only' ]);
  const r = repo(t);
  r.put({ 'rules.js': 'module.exports = [ { id: "a", where: "selector", match: "x", advice: "y" } ];\n' });
  assert.deepStrictEqual(css.loadRules(path.join(r.dir, 'rules.js')).map((x) => x.id), [ 'a' ]);
});

test('extractCss keeps line numbers and blanks ${} expressions', () => {
  const blocks = css.extractCss([ 'foam.CLASS({', '  css: `^ { color: $ink; }`,', '  x: { css: `', '    ^ { padding: ${this.pad}px; }', '  ` }', '});' ].join('\n'));
  assert.deepStrictEqual(blocks.map((b) => b.firstLine), [ 2, 3 ]);
  assert.ok(! blocks[1].css.includes('${') && ! blocks[1].css.includes('this.pad'), blocks[1].css);
  assert.strictEqual(blocks[1].css.length, '\n    ^ { padding: ${this.pad}px; }\n  '.length);
});

test('format', () => {
  assert.strictEqual(css.format({ rule: 'size-round', file: 'src/a.js', line: 12, text: 'border-radius: 8px', advice: 'a corner token' }), 'src/a.js:12: size-round: a corner token\n  border-radius: 8px');
});

test('each fixture gives the findings its comment describes', { skip: NEEDS_FOAM3 }, () => {
  const audit = css.auditor(FOAM3), rules = css.loadRules(RULES);
  assert.deepStrictEqual(brief(audit.auditFile('src/a/Sizes.js', read('sizes.js'), rules)), [
    '7 size-text: font-size: 13px', '8 size-round: border-radius: 8px', '9 size-layer: z-index: 40',
    '10 size-shadow (warn): box-shadow: 0 2px 4px rgba(0,0,0,.2)', '11 size-gap: padding: $gap-s 4px', '14 size-gap: margin: 3px',
    '18 size-round: border-radius: 6px' ]);
  assert.deepStrictEqual(audit.auditFile('src/a/Clean.js', read('clean.js'), rules), []);
  assert.deepStrictEqual(brief(audit.auditFile('src/a/Parts.js', read('parts.js'), rules)), [ '6 own-part: <<card', '7 flex-only: ^a, ^a2' ]);
  assert.deepStrictEqual(brief(audit.auditFile('src/ui/Parts.js', read('parts.js'), rules)), [ '7 flex-only: ^a, ^a2' ], 'a rule is off in its outside folder');
});

test('kindOf names each kind of value part', { skip: NEEDS_FOAM3 }, () => {
  const first = (text) => css.auditor(FOAM3).parser().parseValue(text).components[0];
  assert.deepStrictEqual([ '$gap-s', 'var(--x)', '50%', '0', '1.4', 'auto', '8px', '#fff', 'rgba(0,0,0,.2)' ].map((v) => css.kindOf(first(v))),
    [ 'token', 'var', 'percent', 'keyword:0', 'keyword:1.4', 'keyword:auto', 'literal', 'literal', 'literal' ]);
});

// ---- the css-audit row over a change, in a repo whose foam3 is a link to FOAM3_DIR (left out of git) ----
const CONFIG = "module.exports = { packs: [ 'foam3-traps/foam3' ], options: { cssRules: 'rules.jrl' } };\n";
const view = (cssLines) => [ 'foam.CLASS({', "  name: 'V',", '  css: `', ...cssLines, '  `', '});', '' ].join('\n');
function change(t, before, after, { config = CONFIG, foam3 = true } = {}) {
  const r = repo(t);
  if ( foam3 ) fs.symlinkSync(FOAM3, path.join(r.dir, 'foam3'));
  const commit = (files) => { r.put(files); r.git('add', '--', ...Object.keys(files)); r.git('commit', '-q', '-m', 'x'); };
  commit({ '.claude/checks.config.js': config, 'rules.jrl': fs.readFileSync(RULES, 'utf8'), ...before });
  commit(after);
  return r.script('scripts/check.js', [ 'HEAD~1', 'HEAD' ]);
}
const hits = (out, rule) => out.split('\n').filter((l) => l.includes(': ' + rule));

test('css-audit reports an added literal and not an untouched one; an error blocks', { skip: NEEDS_FOAM3 }, (t) => {
  const r = change(t, { 'src/a/V.js': view([ '    ^ {', '      border-radius: 8px;', '    }' ]) },
    { 'src/a/V.js': view([ '    ^ {', '      border-radius: 8px;', '    }', '    ^x {', '      font-size: 13px;', '    }' ]) });
  assert.deepStrictEqual(hits(r.out, 'size-text').map((l) => l.replace('[agent-checks] ', '')), [ 'src/a/V.js:8: size-text: a text token: $text-s, $text-m' ]);
  assert.ok(! r.out.includes('size-round'), r.out);
  assert.strictEqual(r.code, 1, r.out);
});

test('css-audit marks a warn row a warning that does not block, and honours lint-ok on the line above', { skip: NEEDS_FOAM3 }, (t) => {
  const warn = change(t, { 'src/a/V.js': '// v\n' }, { 'src/a/V.js': view([ '    ^ {', '      box-shadow: 0 1px 2px red;', '    }' ]) });
  assert.strictEqual(hits(warn.out, 'size-shadow (warning)').length, 1, warn.out);
  assert.strictEqual(warn.code, 0, warn.out);
  const ok = change(t, { 'src/a/V.js': '// v\n' }, { 'src/a/V.js': view([ '    ^ {', '      /* lint-ok: size-text a print size */', '      font-size: 13px;', '    }' ]) });
  assert.ok(! ok.out.includes('size-text'), ok.out);
});

test('css-audit blocks a new finding on a changed line and passes the older one beside it; a repeat blocks', { skip: NEEDS_FOAM3 }, (t) => {
  const one = (decls) => view([ '    ^ { ' + decls + ' }' ]);
  const older = change(t, { 'src/a/V.js': one('padding: 10px; border-radius: 8px;') }, { 'src/a/V.js': one('padding: 10px; border-radius: $round-m;') });
  assert.strictEqual(older.code, 0, older.out);
  const added = change(t, { 'src/a/V.js': one('padding: 10px;') }, { 'src/a/V.js': one('padding: 10px; margin: 6px;') });
  assert.ok(added.out.includes('margin: 6px') && ! added.out.includes('padding: 10px'), added.out);
  const repeat = change(t, { 'src/a/V.js': view([ '    ^a { padding: 10px; }' ]) }, { 'src/a/V.js': view([ '    ^a { padding: 10px; }', '    ^b { padding: 10px; }' ]) });
  assert.ok(hits(repeat.out, 'size-gap')[0].includes('src/a/V.js:5:'), repeat.out);
});

test('css-audit is off with no rows file named, and skipped (no crash) with no foam3', { skip: NEEDS_FOAM3 }, (t) => {
  const bad = { 'src/a/V.js': view([ '    ^ {', '      font-size: 13px;', '    }' ]) };
  const off = change(t, { 'src/a/V.js': '// v\n' }, bad, { config: "module.exports = { packs: [ 'foam3-traps/foam3' ] };\n" });
  assert.ok(! off.out.includes('size-text') && off.code === 0, off.out);
  const nofoam = change(t, { 'src/a/V.js': '// v\n' }, bad, { foam3: false });
  assert.ok(! nofoam.out.includes('size-text') && nofoam.code === 0, nofoam.out);
});

test('the css-audit row finds a file a rule names', { skip: NEEDS_FOAM3 }, (t) => {
  assert.ok(caught(change(t, { 'src/a/V.js': '// v\n' }, { 'src/a/V.js': view([ '    <<chip { color: $ink; }' ]) }).out, 'own-part', 'src/a/V.js'));
});
