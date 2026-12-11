// The foam3 pack's line rows, through agent-checks' check.js: each has a planted line it must catch and a near
// miss it must leave. Planted text is built from pieces so this file's own lines do not trip the rows it tests.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkAll, checkChange, caught, ind, repo, CONFIG, lines } = require('./support.js');

const j = (...p) => p.join('');
const fires = (t, files, rule, file) => caught(checkAll(t, files).out, rule, file);
// a bad file fires the rule, a good one at the same path does not
function pair(t, rule, file, bad, good) {
  assert.ok(fires(t, { [file]: bad }, rule, file), rule + ' did not fire on its planted line');
  assert.ok(! fires(t, { [file]: good }, rule, file), rule + ' fired on its near miss');
}

test('find-predicate fires on find_ with a predicate', (t) => {
  pair(t, 'find-predicate', 'src/a/S.java', j('  dao.find', '_(x, EQ(Foo.NAME, n));\n'), '  dao.find_(x, id);\n');
});

test('browser-dialog warns on the browser confirm, not on the modal', (t) => {
  pair(t, 'browser-dialog', 'src/a/V.js', j('  if ( window', ".confirm('Sure?') ) go();\n"), "  await ConfirmationModal.create({}).ask(x, 'Sure?');\n");
  assert.match(checkAll(t, { 'src/a/V.js': j('  window', ".alert('x');\n") }).out, /browser-dialog \(warning\)/);
});

test('media-rem fires on rem in a media query, not px', (t) => {
  pair(t, 'media-rem', 'src/a/V.js', j('  css: `@media (min-width: 40', 'rem) { ^ { x: 1 } }`\n'), '  css: `@media (min-width: 640px) { ^ { x: 1 } }`\n');
});

test('sticky-attr fires on a query by the select attribute, not on the wrapper query', (t) => {
  pair(t, 'sticky-attr', 'src/a/V.js', j("  el.querySelector('sel", "ect[data-x]');\n"), "  el.querySelector('[data-x] select');\n");
});

test('always-true, container-type, element-method-name and clickable-span each fire on their planted line', (t) => {
  pair(t, 'always-true', 'src/a/test/ATest.js', j('  this.test(', 'true, "x");\n'), '  this.test(a === 1, "x");\n');
  pair(t, 'container-type', 'src/a/V.js', j('  css: `^ { container', '-type: inline-size; }`\n'), '  css: `^ { display: grid; }`\n');
  pair(t, 'element-method-name', 'src/a/V.js', j('    function lo', 'ad() {\n'), '    function loadRows() {\n');
  pair(t, 'clickable-span', 'src/a/V.js', j("    this.start('span').on('cl", "ick', this.go);\n"), "    this.start(this.Button).on('click', this.go);\n");
});

const DEL = '.dele' + 'te.';
test('delete-permission catches a .delete. grant in jrl, js and java', (t) => {
  assert.ok(fires(t, { 'src/a/p.jrl': 'p({"source":"term' + DEL + '*"})\n' }, 'delete-permission', 'src/a/p.jrl'));
  assert.ok(fires(t, { 'src/a/P.js': "const p = 'term" + DEL + "' + id;\n" }, 'delete-permission', 'src/a/P.js'));
  assert.ok(fires(t, { 'src/a/P.java': 'String p = "term' + DEL + '*";\n' }, 'delete-permission', 'src/a/P.java'));
});
test('delete-permission leaves the map.delete action, a delete method and .remove.', (t) => {
  const out = checkAll(t, { 'src/a/actions.jrl': 'p({"action":"map.delete"})\n', 'src/a/B.js': "map.delete(key);\nconst p = 'term.remove.*';\nthis.delete.foo();\n" }).out;
  assert.ok(! out.includes('delete-permission'), out);
});

const V2 = 'foam.comics.' + 'v2.';
test('comics-v2-screen catches the old v2 list and summary screens, and leaves the v2 config and v3', (t) => {
  assert.ok(fires(t, { 'src/a/L.js': '  .tag(' + V2 + 'DAOBrowseControllerView, { config: c })\n' }, 'comics-v2-screen', 'src/a/L.js'));
  assert.ok(fires(t, { 'src/a/menus.jrl': 'p({"browseController":{"class":"' + V2 + 'DAOSummaryView"}})\n' }, 'comics-v2-screen', 'src/a/menus.jrl'));
  const out = checkAll(t, { 'src/a/M.js': "  'foam.comics.v2.DAOControllerConfig',\n  { class: 'foam.comics.v2.CannedQuery' },\n  'foam.comics.v3.DAOController',\n" }).out;
  assert.ok(! out.includes('comics-v2-screen'), out);
});

test('dropped-adduser catches a statement that is only the call, and leaves a used result', (t) => {
  const out = checkAll(t, { 'src/a/S.js': '  s.addUser(u);\n  new Subject.Builder(x).setUser(a).build().addUser(p);\n' }).out;
  assert.strictEqual(out.split('\n').filter((l) => caught(l, 'dropped-adduser', 'src/a/S.js')).length, 2, out);
  const used = checkAll(t, { 'src/a/S.java': [ '  x.put("subject", s.addUser(u));', '  return s.addUser(u);', '  Subject s2 = s.addUser(u);',
    '  s2 = s.addUser(u);', '  foo(s.addUser(u));', '  // s.addUser(u);', '  Subject s3 = s.addUser(u).addUser(v);', '' ].join('\n') }).out;
  assert.ok(! used.includes('dropped-adduser'), used);
});

const THEN = '.th' + 'en(';
test('then-no-catch warns on dao.find(...).then without catch and not with', (t) => {
  const out = checkAll(t, { 'src/a/L.js': [ '// l', '    this.termDAO.find(id)' + THEN + '(t) => this.term = t);',
    '    this.termDAO.find(id)' + THEN + '(t) => this.term = t).catch((e) => this.fail(e));', '' ].join('\n') }).out;
  const hits = out.split('\n').filter((l) => l.includes(': then-no-catch'));
  assert.strictEqual(hits.length, 1, out);
  assert.ok(hits[0].includes('src/a/L.js:2:'), out);
});

const TC = 'text' + 'Content';
test('hidden-text blocks a new button textContent read in a test, and leaves other reads and other files', (t) => {
  const r = checkAll(t, { 'src/a/test/ATest.js': [ '// t',
    "      x.test(root.querySelector('[data-action=save]')." + TC + " === 'Save', 'label');", '' ].join('\n') });
  assert.ok(caught(r.out, 'hidden-text', 'src/a/test/ATest.js'), r.out);
  assert.strictEqual(r.code, 1, r.out);
  const ok = checkAll(t, { 'src/a/test/ATest.js': [ '// t', '      x.test(/Saved/.test(card.' + TC + '), "a card");',
    '      var m = button.' + TC + '; // lint-ok: hidden-text the premise of a test', '' ].join('\n'), 'src/a/B.js': 'var t = button.' + TC + ';\n' });
  assert.ok(! ok.out.includes('hidden-text'), ok.out);
});

const MT = 'src/a/test/XTest.js', MV = 'src/a/MV.js';
const MTRUE = 'this.test(' + 'true, "x");';
const SPAN = "this.start('span').on('click', this.go)", SPAN_A = "this.start('span')", SPAN_B = ".on('click', this.go)";
test('a re-indented always-true line passes; the same line newly added still fails', (t) => {
  const after = { [MT]: ind(2, 'code: function() {') + ind(6, MTRUE) + ind(2, '}') };
  assert.ok(! caught(checkChange(t, { [MT]: ind(2, 'function a() {') + ind(4, MTRUE) + ind(2, '}') }, after).out, 'always-true', MT));
  assert.ok(caught(checkChange(t, { [MT]: ind(2, '// none') }, after).out, 'always-true', MT));
});
test('a re-indented clickable-span (one line or two) passes; a new one fails, also over two lines', (t) => {
  assert.ok(! caught(checkChange(t, { [MV]: ind(2, SPAN + ';') }, { [MV]: ind(6, SPAN + ';') }).out, 'clickable-span', MV));
  assert.ok(! caught(checkChange(t, { [MV]: ind(2, SPAN_A) + ind(2, SPAN_B + ';') }, { [MV]: ind(6, SPAN_A) + ind(6, SPAN_B + ';') }).out, 'clickable-span', MV));
  assert.ok(caught(checkChange(t, { [MV]: ind(2, '// none') }, { [MV]: ind(6, SPAN + ';') }).out, 'clickable-span', MV));
  const two = checkChange(t, { [MV]: ind(2, '// none') }, { [MV]: ind(6, SPAN_A) + ind(6, SPAN_B + ';') });
  assert.ok(caught(two.out, 'clickable-span', MV), two.out);
  assert.strictEqual(two.code, 1, two.out);
  const half = checkChange(t, { [MV]: ind(2, SPAN_A) + ind(2, ".on('hover', x);") }, { [MV]: ind(6, SPAN_A) + ind(6, SPAN_B + ';') });
  assert.ok(caught(half.out, 'clickable-span', MV), half.out);
  const marked = checkChange(t, { [MV]: ind(2, '// none') }, { [MV]: ind(6, SPAN_A + ' // lint-ok: clickable-span a drag handle') + ind(6, SPAN_B + ';') });
  assert.ok(! caught(marked.out, 'clickable-span', MV), marked.out);
});

// Forms that foam3's own code marks as old: a planted line, a near miss, and a lint-ok with a why.
const OLD_FORMS = [
  { rule: 'merge-delay', file: 'src/a/V.js', planted: "      name: 'onEdit', isMerged: true, mergeDelay: 100,", nearMiss: "      name: 'onEdit', isMerged: true, delay: 100, // was the merge delay" },
  { rule: 'menu-authenticate', file: 'src/a/menus.jrl', planted: 'p({"class":"foam.core.menu.Menu","id":"a","authenticate":true})', nearMiss: 'p({"class":"foam.core.menu.Menu","id":"a","authorizationStatus":"PUBLIC","keywords":["authenticated"]})' },
  { rule: 'stack-block', file: 'src/a/V.js', planted: '      stack.push(this.StackBlock.create({ view: v, parent: this }));', nearMiss: '      stack.push(v, this); // the navigation Stack takes the view, never a StackBlock' },
  { rule: 'onload-sub', file: 'src/a/V.js', planted: '      this.onDetach(this.onload.sub(this.afterLoad));', nearMiss: '      img.onload = this.afterLoad; window.onload.subject = 1;' },
  { rule: 'el-promise', file: 'src/a/V.js', planted: '      last.el().then(follow);', nearMiss: '      follow(last.el_()); var m = this.model(); var l = row.label();' },
  { rule: 'escaped-client', file: 'src/a/services.jrl', planted: '  "client": "{\\"of\\":\\"a.B\\"}"', nearMiss: '  "client": """{"of":"a.B"}""",\n  "description": "the \\"client\\" of a.B"' },
  { rule: 'ctrl-reach', file: 'src/a/V.js', planted: "      this.ctrl.notify('Saved', '', 'INFO', true);", nearMiss: "      this.notify('Saved', '', 'INFO', true); var c = this.ctrlKey; self.ctrl.x = 1;" }
];
OLD_FORMS.forEach(({ rule, file, planted, nearMiss }) => {
  const head = file.endsWith('.jrl') ? '' : '// t\n';
  test(rule + ' blocks a planted line, leaves a near miss, and is cleared by a lint-ok with a why only', (t) => {
    const r = checkChange(t, { [file]: head }, { [file]: head + planted + '\n' });
    assert.ok(caught(r.out, rule, file), r.out);
    assert.strictEqual(r.code, 1, r.out);
    const near = checkChange(t, { [file]: head }, { [file]: head + nearMiss + '\n' });
    assert.ok(! near.out.includes(': ' + rule), near.out);
    assert.ok(! checkChange(t, { [file]: head }, { [file]: head + planted + ' // lint-ok: ' + rule + ' the premise of a test\n' }).out.includes(': ' + rule));
    assert.ok(caught(checkChange(t, { [file]: head }, { [file]: head + planted + ' // lint-ok: ' + rule + '\n' }).out, rule, file));
  });
});

test('menu-authenticate reads a menus.jrl anywhere outside foam3, never a services.jrl', (t) => {
  const r = checkChange(t, { 'src/a/services.jrl': '' }, { 'src/a/services.jrl': 'p({\n  "class":"foam.core.boot.CSpec",\n  "name":"ourOwnDAO",\n  "authenticate": false\n})\n' });
  assert.ok(! r.out.includes('menu-authenticate'), r.out);
  const menus = checkChange(t, { 'deployment/x/menus.jrl': '' }, { 'deployment/x/menus.jrl': 'p({"class":"foam.core.menu.Menu","id":"b","authenticate":false})\n' });
  assert.ok(caught(menus.out, 'menu-authenticate', 'deployment/x/menus.jrl'), menus.out);
});

const CTRL = (n) => "      this.ctrl.notify('" + n + "');\n";
test('ctrl-reach leaves an old line that is edited, moved or traded; one more blocks; a renamed file keeps its count', (t) => {
  const before = { 'src/a/V.js': '// t\n' + CTRL('a') + CTRL('b') + '// end\n' };
  assert.ok(! checkChange(t, before, { 'src/a/V.js': '// t\n' + CTRL('a') + CTRL('b2') + '// end\n' }).out.includes('ctrl-reach'));
  assert.ok(! checkChange(t, before, { 'src/a/V.js': '// t\n' + CTRL('c') + '// end\n' + CTRL('a') }).out.includes('ctrl-reach'));
  assert.ok(caught(checkChange(t, before, { 'src/a/V.js': '// t\n' + CTRL('a') + CTRL('b') + CTRL('c') + '// end\n' }).out, 'ctrl-reach', 'src/a/V.js'));
  const r = repo(t);
  r.put({ '.claude/checks.config.js': CONFIG });
  r.commit({ 'src/a/V.js': CTRL('a') + lines(30) });
  r.mv('src/a/V.js', 'src/b/W.js');
  r.put({ 'src/b/W.js': CTRL('a') + lines(30) + '// one more\n' });
  r.git('add', '-A'); r.git('commit', '-q', '-m', 'mv');
  const moved = r.script('scripts/check.js', [ 'HEAD~1', 'HEAD' ]);
  assert.ok(! moved.out.includes('ctrl-reach'), moved.out);
  assert.ok(! checkChange(t, { 'src/a/test/VTest.js': '// t\n' }, { 'src/a/test/VTest.js': '// t\n' + CTRL('a') }).out.includes('ctrl-reach'), 'a test is not read');
});

test('the source rows read only the source folders, and nothing under foam3', (t) => {
  const bad = j('  dao.find', '_(x, EQ(Foo.NAME, n));\n');
  const out = checkAll(t, { 'tools/a/S.java': j("  el.querySelector('sel", "ect[data-x]');\n"), 'foam3/src/foam/a/S.java': bad, 'src/a/S.java': bad }).out;
  assert.ok(caught(out, 'find-predicate', 'src/a/S.java'), out);
  assert.ok(! out.includes('foam3/src'), out);
  const roots = "module.exports = { packs: [ 'foam3-traps/foam3' ], roots: [ 'app' ] };\n";
  const other = checkAll(t, { 'app/a/V.js': j('    function lo', 'ad() {\n'), 'src/a/V.js': j('    function lo', 'ad() {\n') }, roots).out;
  assert.ok(caught(other, 'element-method-name', 'app/a/V.js') && ! caught(other, 'element-method-name', 'src/a/V.js'), other);
});

test('no rule message names an app package', () => {
  const pack = require('../packs/foam3.js');
  for ( const row of [ ...pack.lineRows, ...pack.fileRows ] ) assert.doesNotMatch(row.why, /\bcom\.\w+\.\w+/, row.id);
});
