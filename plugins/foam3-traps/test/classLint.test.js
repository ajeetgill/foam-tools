// The class lint: foam3 builds the app's classes and the lint checks the classes themselves (constant clashes,
// shadowed Element methods, x and y on a Java class). It runs as the class-lint commit check and as a hint before
// a build. It loads foam3, so it needs FOAM3_DIR; the "no foam3 here" path does not.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { repo, FOAM3, NEEDS_FOAM3 } = require('./support.js');

const POM = "foam.POM({ name: 'demo', excludes: [ '*' ], projects: [ { name: 'foam3/pom' }, { name: 'src/demo/pom' } ] });\n";
const pomOf = (names) => "foam.POM({ name: 'demo-src', files: [ " + names.map((n) => "{ name: '" + n + "', flags: 'js|java' }").join(', ') + ' ] });\n';
const THING = (extra = '') => [ 'foam.CLASS({', "  package: 'demo',", "  name: 'Thing',", "  properties: [ 'width' ],",
  "  constants: [ { name: 'WIDTH', value: 1 } ]" + extra, '});', '' ].join('\n');

// An app repo whose foam3 is a link (left out of git); `files` are staged, not committed. With foam3: false the
// foam3 folder holds only an empty src/ (the foam3 pack loads, but foam3's build tool is not there).
function app(t, files, { foam3 = true, config = null } = {}) {
  const r = repo(t);
  if ( foam3 ) fs.symlinkSync(FOAM3, path.join(r.dir, 'foam3'));
  else fs.mkdirSync(path.join(r.dir, 'foam3', 'src'), { recursive: true });
  r.put({ 'README.md': 'x\n' }); r.git('add', 'README.md'); r.git('commit', '-q', '-m', 'start');
  const all = { 'pom.js': POM, ...files, ...( config ? { '.claude/checks.config.js': config } : {} ) };
  r.put(all); r.git('add', '--', ...Object.keys(all));
  return r;
}
const CONFIG = (options = '{}') => "module.exports = { packs: [ 'agent-checks/generic', 'foam3-traps/foam3' ], options: " + options + ' };\n';
const commit = (r) => r.script('scripts/git-hook.js', [ 'before-commit' ]);

test('a constant that clashes with a property blocks the commit, naming the file, the line, the rule and the fix', { skip: NEEDS_FOAM3 }, (t) => {
  const r = app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': THING() }, { config: CONFIG() });
  const x = commit(r);
  assert.strictEqual(x.code, 1, x.err);
  assert.match(x.err, /^src\/demo\/Thing\.js:5: constant-clash: demo\.Thing: WIDTH <- property width, constant WIDTH\. .*rename/im);
  assert.match(x.err, /lint-ok: <rule> <why>/);
});

test('a constant listed before the property it clashes with (foam3 then fails to build the class) is a constant-clash too', { skip: NEEDS_FOAM3 }, (t) => {
  const first = [ 'foam.CLASS({', "  package: 'demo',", "  name: 'Thing',", "  constants: [ { name: 'WIDTH', value: 1 } ],",
    "  properties: [ 'width' ]", '});', '' ].join('\n');
  const x = commit(app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': first }, { config: CONFIG() }));
  assert.strictEqual(x.code, 1, x.err);
  assert.match(x.err, /^src\/demo\/Thing\.js:4: constant-clash: demo\.Thing: WIDTH <- property width, constant WIDTH\. .*rename/im);
  assert.doesNotMatch(x.err, /build-failed/);
});

test('a lint-ok with a reason on the line clears it; with no reason it does not', { skip: NEEDS_FOAM3 }, (t) => {
  const marked = (why) => THING().replace("value: 1 } ]", "value: 1 } ] // lint-ok: constant-clash" + why);
  assert.strictEqual(commit(app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': marked(' kept for an old client') }, { config: CONFIG() })).code, 0);
  assert.strictEqual(commit(app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': marked('') }, { config: CONFIG() })).code, 1);
});

test('with a class prefix only those classes are checked; with none, every class outside foam3, and none of foam3\'s', { skip: NEEDS_FOAM3 }, (t) => {
  assert.strictEqual(commit(app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': THING() }, { config: CONFIG("{ classPrefix: 'other.' }") })).code, 0);
  const r = app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': THING().replace(/\n  constants.*\n/, '\n') });
  const x = r.script('../foam3-traps/lib/classLint.js', []);
  assert.match(x.out, /^\[class-lint\] 1 classes checked, 0 findings$/m, x.out + x.err);
});

test('a shadowed Element method and an x on a Java class are found too', { skip: NEEDS_FOAM3 }, (t) => {
  const view = "foam.CLASS({\n  package: 'demo',\n  name: 'Card',\n  extends: 'foam.u2.View',\n  properties: [ 'tag' ]\n});\n";
  const point = "foam.CLASS({\n  package: 'demo',\n  name: 'Point',\n  properties: [ 'x' ]\n});\n";
  const r = app(t, { 'src/demo/pom.js': pomOf([ 'Card', 'Point' ]), 'src/demo/Card.js': view, 'src/demo/Point.js': point });
  const out = r.script('../foam3-traps/lib/classLint.js', []).out;
  assert.match(out, /src\/demo\/Card\.js:5: element-shadow: demo\.Card: Property tag hides foam\.u2\.Element\.tag\(\)/);
  assert.match(out, /src\/demo\/Point\.js:4: java-xy: demo\.Point: property x makes getX\(\) in Java/);
});

test('before a build, uncommitted .js changes are linted and a trap is advised; a read of build.sh is not', { skip: NEEDS_FOAM3 }, (t) => {
  const r = app(t, { 'src/demo/pom.js': pomOf([ 'Thing' ]), 'src/demo/Thing.js': THING() }, { config: CONFIG() });
  const hook = (command) => {
    const x = r.script('scripts/hook.js', [ 'PreToolUse' ], { input: JSON.stringify({ cwd: r.dir, session_id: 's', tool_name: 'Bash', tool_input: { command } }) });
    return x.out ? JSON.parse(x.out).hookSpecificOutput.additionalContext : '';
  };
  assert.match(hook('./build.sh -a'), /constant-clash/);
  assert.strictEqual(hook('cat build.sh'), '');
  assert.strictEqual(hook('cd foam3 && ./build.sh --install'), '');
});

test('with a foam3 folder but no foam3 build tool the class lint says it is skipped, and the model-server-clash check still runs', (t) => {
  const model = "foam.CLASS({\n  package: 'a.model',\n  name: 'Thing',\n  properties: [\n    { class: 'String', name: 'owner', required: true }\n  ]\n});\n";
  const dao = "foam.CLASS({\n  package: 'a.dao',\n  name: 'ThingDAO',\n  javaImports: [ 'a.model.Thing' ],\n  methods: [ { name: 'put_', javaCode: `\n        Thing t = (Thing) obj;\n        t.setOwner(\"x\");\n        return getDelegate().put_(x, t);\n  ` } ]\n});\n";
  const clean = app(t, { 'src/a/model/Thing.js': model.replace('required: true', 'required: false') }, { foam3: false, config: CONFIG() });
  const ok = commit(clean);
  assert.strictEqual(ok.code, 0, ok.err);
  assert.strictEqual(ok.err.split('\n').filter((l) => l === 'class lint skipped: no foam3 here').length, 1, ok.err);
  const clash = commit(app(t, { 'src/a/model/Thing.js': model, 'src/a/dao/ThingDAO.js': dao }, { foam3: false, config: CONFIG() }));
  assert.strictEqual(clash.code, 1, clash.err);
  assert.match(clash.err, /src\/a\/dao\/ThingDAO\.js:\d+: model-server-clash: /);
});

test('with foam3 but no pom.js in the top folder the class lint says it is skipped, and the commit passes', (t) => {
  const r = repo(t);
  r.put({ 'foam3/tools/pmake.js': 'throw new Error("not run");\n', 'foam3/src/.keep': '', 'README.md': 'x\n' }); r.git('add', 'README.md'); r.git('commit', '-q', '-m', 'start');
  r.put({ '.claude/checks.config.js': CONFIG(), 'src/a/Thing.js': "foam.CLASS({ package: 'a', name: 'Thing' });\n" });
  r.git('add', '.claude/checks.config.js', 'src/a/Thing.js');
  const x = commit(r);
  assert.strictEqual(x.code, 0, x.err);
  assert.match(x.err, /^class lint skipped: no pom\.js in the top folder$/m);
});

test('with a foam3 that does not record each model\'s file, the lint records it, so a finding still names the file', (t) => {
  const saved = globalThis.foam;
  t.after(() => { globalThis.foam = saved; });
  const made = [];
  const boot = (m) => made.push(m);
  globalThis.foam = { sourceFile: '/app/src/demo/Thing.js', CLASS: boot };
  const maker = require('../lib/FoamTrapLintMaker.js');
  // before foam3's last foam.CLASS (it makes foam.USED) a wrap would run at build time and see another file
  maker.visitPOM();
  assert.strictEqual(foam.CLASS, boot, 'not wrapped before foam.USED exists');
  foam.USED = {};
  globalThis.foam.CLASS = (m) => boot(m);
  maker.visitPOM();
  const wrapped = foam.CLASS;
  maker.visitPOM();
  assert.strictEqual(foam.CLASS, wrapped, 'wrapped once per replacement');
  foam.CLASS({ name: 'Thing' });
  foam.CLASS({ name: 'Other', source: '/kept.js' });
  assert.deepStrictEqual(made.map((m) => m.source), [ '/app/src/demo/Thing.js', '/kept.js' ]);
});
