// The foam3 pack's file rows, through agent-checks' check.js: a CSpec copied from foam3, a decorator that leaves a
// door open, a refinement that replaces a foam3 method, a reset without a purge, a test that is not registered, and
// a Reference no decorator reads.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkAll, caught } = require('./support.js');

const j = (...p) => p.join('');
const lint = (t, files) => checkAll(t, files).out;

const FOAM3 = { 'foam3/src/foam/mail/services.jrl': 'p({\n  "class":"foam.core.boot.CSpec",\n  "name":"emailTemplateDAO",\n  "serviceScript":"""\n    return null;\n  """\n})\n' };
const row = (name, body) => 'p({\n  "class":"foam.core.boot.CSpec",\n  "name":"' + name + '",\n' + body + '\n})\n';
const SCRIPT = '  "serviceScript":"""\n    return null;\n  """';
const SJ = 'src/a/services.jrl';

test('cspec-copy catches a full copy of a foam3 row, a row that sets only client, and a one-line row', (t) => {
  assert.ok(caught(lint(t, { ...FOAM3, [SJ]: row('emailTemplateDAO', SCRIPT) }), 'cspec-copy', SJ));
  assert.ok(caught(lint(t, { ...FOAM3, [SJ]: row('emailTemplateDAO', '  "client":"{}"') }), 'cspec-copy', SJ));
  assert.ok(caught(lint(t, { ...FOAM3, [SJ]: row('emailTemplateDAO', '  "boxClass":"a.B",\n  "client":"{}"') }), 'cspec-copy', SJ));
  assert.ok(caught(lint(t, { ...FOAM3, [SJ]: 'p({"class":"foam.core.boot.CSpec", "name":"emailTemplateDAO", "serviceScript":"""x"""})\n' }), 'cspec-copy', SJ));
});
test('cspec-copy leaves a partial row, an app row foam3 does not have, and the row after a one-line row', (t) => {
  assert.ok(! caught(lint(t, { ...FOAM3, [SJ]: row('emailTemplateDAO', '  "boxClass":"a.B"') + row('emailTemplateDAO', '  "serviceClass":"a.C"') }), 'cspec-copy', SJ));
  assert.ok(! caught(lint(t, { ...FOAM3, [SJ]: row('emailTemplateDAO', '  "serve":false') }), 'cspec-copy', SJ));
  assert.ok(! caught(lint(t, { ...FOAM3, [SJ]: row('ourOwnDAO', SCRIPT) }), 'cspec-copy', SJ));
  assert.ok(! caught(lint(t, { ...FOAM3, [SJ]: 'p({"class":"foam.core.boot.CSpec", "name":"ourOwnDAO", "serve":true})\n' + row('emailTemplateDAO', '  "boxClass":"a.B"') }), 'cspec-copy', SJ));
});
test('cspec-copy names the lint-ok marker, and the marker clears a partial row that must set serviceScript', (t) => {
  const partial = row('emailTemplateDAO', '  "boxClass":"a.B",\n' + SCRIPT);
  const out = lint(t, { ...FOAM3, [SJ]: partial });
  assert.ok(out.includes('// lint-ok: cspec-copy <why>'), out);
  assert.ok(! caught(lint(t, { ...FOAM3, [SJ]: '// lint-ok: cspec-copy the box needs its own script\n' + partial }), 'cspec-copy', SJ));
});
test('cspec-copy accepts a copy-of marker above or on the row when its test exists, not a missing test or after a blank line', (t) => {
  const marker = '// copy-of foam3 foam3/src/foam/mail/services.jrl test MailCompareTest\n';
  const testFile = { 'src/a/test/MailCompareTest.js': '// t\n' };
  assert.ok(! caught(lint(t, { ...FOAM3, ...testFile, [SJ]: marker + row('emailTemplateDAO', SCRIPT) }), 'cspec-copy', SJ));
  assert.ok(! caught(lint(t, { ...FOAM3, ...testFile, [SJ]: row('emailTemplateDAO', '  ' + marker + SCRIPT) }), 'cspec-copy', SJ));
  assert.ok(caught(lint(t, { ...FOAM3, [SJ]: marker.replace('MailCompareTest', 'NoSuchTest') + row('emailTemplateDAO', SCRIPT) }), 'cspec-copy', SJ));
  assert.ok(caught(lint(t, { ...FOAM3, ...testFile, [SJ]: marker + '\n' + row('emailTemplateDAO', SCRIPT) }), 'cspec-copy', SJ));
});

test('doors fires on a decorator that overrides remove_ and not removeAll_', (t) => {
  const one = (body) => `public class D extends ProxyDAO {\n${body}\n}\n`;
  const rm = j('  public FObject remove', '_(X x, FObject o) { return super.remove_(x, o); }');
  const all = j('  public void removeAll', '_(X x, long s, long l, Sink k, Predicate p) { }');
  assert.ok(caught(lint(t, { 'src/a/D.java': one(rm) }), 'doors', 'src/a/D.java'));
  assert.ok(! caught(lint(t, { 'src/a/D.java': one(rm + '\n' + all) }), 'doors', 'src/a/D.java'), 'removeAll_ overridden');
  assert.ok(! caught(lint(t, { 'src/a/D.java': one(rm + '\n  // doors: a remove only') }), 'doors', 'src/a/D.java'), 'doors: comment');
});

test('reset-no-purge warns on RESET_CMD with no PURGE_CMD', (t) => {
  const bad = j('  this.dao.cmd(foam.dao.DAO.RE', 'SET_CMD);\n');
  assert.match(lint(t, { 'src/a/V.js': bad }), /src\/a\/V\.js: reset-no-purge \(warning\)/);
  assert.ok(! caught(lint(t, { 'src/a/V.js': j('  this.dao.cmd(foam.dao.DAO.PURGE_CMD);\n', bad) }), 'reset-no-purge', 'src/a/V.js'));
});

test('refine-replaces warns when a refinement redefines a method foam3 has', (t) => {
  const foam3 = { 'foam3/src/foam/x/Thing.js': "foam.CLASS({ package: 'foam.x', name: 'Thing', methods: [\n  function frob() { return 1; }\n] });\n" };
  const refine = (m) => `foam.CLASS({ refines: 'foam.x.Thing', methods: [\n  function ${m}() { return 2; }\n] });\n`;
  assert.ok(caught(lint(t, { ...foam3, 'src/a/R.js': refine('frob') }), 'refine-replaces', 'src/a/R.js'));
  assert.ok(! caught(lint(t, { ...foam3, 'src/a/R.js': refine('other') }), 'refine-replaces', 'src/a/R.js'));
  assert.ok(! caught(lint(t, { ...foam3, 'src/a/R.js': refine('frob').replace('methods: [', 'methods: [ // COPIED FROM FOAM3 src/foam/x/Thing.js:2') }), 'refine-replaces', 'src/a/R.js'));
});

test('test-registered fires on a test class missing from its folder\'s tests.jrl or pom.js', (t) => {
  const tc = "foam.CLASS({ package: 'a.test', name: 'FooTest', extends: 'foam.core.test.Test' });\n";
  assert.ok(caught(lint(t, { 'src/a/test/FooTest.js': tc }), 'test-registered', 'src/a/test/FooTest.js'));
  assert.ok(caught(lint(t, { 'src/a/test/FooTest.js': tc, 'src/a/test/tests.jrl': 'p({"class":"a.test.FooTest","id":"FooTest"})\n' }), 'test-registered', 'src/a/test/FooTest.js'));
  const good = lint(t, { 'src/a/test/FooTest.js': tc, 'src/a/test/tests.jrl': 'p({"class":"a.test.FooTest","id":"FooTest"})\n', 'src/a/test/pom.js': "foam.POM({ files: [ { name: 'FooTest' } ] });\n" });
  assert.ok(! caught(good, 'test-registered', 'src/a/test/FooTest.js'), good);
});

test('unchecked-reference warns on a Reference of a served model that no decorator reads', (t) => {
  const model = (extra) => "foam.CLASS({\n  package: 'a.model',\n  name: 'Thing',\n  properties: [\n    { class: 'Reference', of: 'a.model.Owner', name: 'owner'" + extra + " }\n  ]\n});\n";
  const served = { 'src/a/services.jrl': 'p({"class":"foam.core.boot.CSpec","name":"thingDAO","serviceScript":"""return new foam.dao.EasyDAO.Builder(x).setOf(a.model.Thing.getOwnClassInfo()).build();"""})\n' };
  assert.match(lint(t, { ...served, 'src/a/model/Thing.js': model('') }), /src\/a\/model\/Thing\.js: unchecked-reference \(warning\)/);
  const reader = { 'src/a/dao/ThingDAO.js': "foam.CLASS({ name: 'ThingDAO', methods: [ { name: 'put_', javaCode: 'Thing t = (Thing) obj; check(t.getOwner());' } ] });\n" };
  assert.ok(! caught(lint(t, { ...served, ...reader, 'src/a/model/Thing.js': model('') }), 'unchecked-reference', 'src/a/model/Thing.js'));
  assert.ok(! caught(lint(t, { ...served, 'src/a/model/Thing.js': model(", // trusted: set by the server only\n") }), 'unchecked-reference', 'src/a/model/Thing.js'));
  assert.ok(! caught(lint(t, { 'src/a/model/Thing.js': model('') }), 'unchecked-reference', 'src/a/model/Thing.js'), 'a model no CSpec serves');
});
