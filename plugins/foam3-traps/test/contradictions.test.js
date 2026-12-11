// contradictions.js, the model-server-clash check: a form that lets a person do what a server rule refuses, or
// asks for a value the server fills.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const c = require('../lib/contradictions.js');
const { repo } = require('./support.js');

const model = (props) => "foam.CLASS({\n  package: 'a.model',\n  name: 'Thing',\n  properties: [\n" + props + "\n  ]\n});\n";
const dao = (body) => "foam.CLASS({\n  package: 'a.dao',\n  name: 'ThingDAO',\n  javaImports: [ 'a.model.Thing' ],\n  methods: [ { name: 'put_', javaCode: `\n" + body + "\n  ` } ]\n});\n";
const scan = (m, d) => c.scanFiles({ 'src/a/model/Thing.js': m, 'src/a/dao/ThingDAO.js': d });
const kinds = (found) => found.map((f) => f.kind + ':' + f.prop);

const SETS = '        Thing t = (Thing) obj;\n        t.setOwner("x");\n        return getDelegate().put_(x, t);';
const REFUSES = '        Thing sent = (Thing) obj;\n        Thing old = (Thing) getDelegate().find_(x, sent.getId());\n        if ( old != null && ! SafetyUtil.equals(old.getOwner(), sent.getOwner()) ) throw new IllegalStateException("no");\n        return getDelegate().put_(x, sent);';

test('flags a required editable property that the server sets', () => {
  assert.deepStrictEqual(kinds(scan(model("    { class: 'String', name: 'owner', required: true }"), dao(SETS))), [ 'filled-but-required:owner' ]);
  assert.deepStrictEqual(kinds(scan(model("    { class: 'String', name: 'owner', requiredWhen: function() { return true; } }"), dao(SETS))), [ 'filled-but-required:owner' ]);
});

test('does not flag a read-only, hidden, optional or unrelated-model property the server sets', () => {
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner', required: true, updateVisibility: 'RO', createVisibility: 'HIDDEN' }"), dao(SETS)), []);
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner', required: true, visibility: 'HIDDEN' }"), dao(SETS)), []);
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner' }"), dao(SETS)), []);
  assert.deepStrictEqual(c.scanFiles({ 'src/a/model/Thing.js': model("    { class: 'String', name: 'owner', required: true }"), 'src/a/dao/ThingDAO.js': dao(SETS).replace("'a.model.Thing'", "'b.model.Other'") }), []);
});

test('flags an editable property whose every change the server refuses', () => {
  assert.deepStrictEqual(kinds(scan(model("    { class: 'String', name: 'owner' }"), dao(REFUSES))), [ 'changed-but-refused:owner' ]);
});

test('does not flag a refusal on a read-only property, a conditional one, or one between two different rows', () => {
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner', updateVisibility: 'RO' }"), dao(REFUSES)), []);
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner' }"), dao(REFUSES.replace('old != null &&', 'old != null && hasIssues(x, old) &&'))), []);
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner' }"), dao(REFUSES.replace('find_(x, sent.getId())', 'find_(x, sent.getParent())'))), []);
});

test('a lint-ok line, on the decorator or on the property, silences it', () => {
  assert.deepStrictEqual(scan(model("    { class: 'String', name: 'owner' }"), dao(REFUSES.replace('        if (', '        // lint-ok: model-server-clash the form hides it elsewhere\n        if ('))), []);
  assert.deepStrictEqual(scan(model("    // lint-ok: model-server-clash a person may not see this\n    { class: 'String', name: 'owner', required: true }"), dao(SETS)), []);
});

test('scanTree reads the tracked files of the source roots it is given, and format names the rule and the fix', (t) => {
  const r = repo(t);
  r.commit({ 'app/a/model/Thing.js': model("    { class: 'String', name: 'owner', required: true }"), 'app/a/dao/ThingDAO.js': dao(SETS) });
  assert.deepStrictEqual(c.scanTree(r.dir, [ 'src' ]), []);
  const found = c.scanTree(r.dir, [ 'app' ]);
  assert.deepStrictEqual(kinds(found), [ 'filled-but-required:owner' ]);
  assert.match(c.format(found[0]), /^app\/a\/dao\/ThingDAO\.js:\d+: model-server-clash: .*updateVisibility RO/);
});
