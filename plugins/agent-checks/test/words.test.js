// lib/words.js, one word per thing in the text people read. The rows are made up for the test.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const words = require('../lib/words.js');
const { repo } = require('./support.js');

const ROWS = [
  { old: 'folder', new: 'shelf', re: /\b[Ff]olders?\b/g },
  { old: 'Asks', new: 'Requests', re: /\b[Aa]sks?\b/g, nounOnly: true },
  { old: 'Term (a glossary entry)', new: 'Word', re: /\b[Tt]erms?\b(?! of Service\b)/g, unless: /\b(?:agree|accept)\b/i }
];
const flagged = (file, text, opts) => words.scanText(file, text, ROWS, opts).length > 0;

test('reads a label, a message, a journal label and an exception message', () => {
  assert.ok(flagged('a.js', "    { name: 'menu', label: 'Folder' },\n"));
  assert.ok(flagged('a.js', "    { name: 'EMPTY', message: 'No folder yet' },\n"));
  assert.ok(flagged('menus.jrl', 'p({"id":"a","label":"Folders"})\n'));
  assert.ok(flagged('A.java', '        throw new ValidationException("A view cannot move to another folder.");\n'));
});

test('a noun-only row: a noun mid-sentence is flagged, a verb is not', () => {
  assert.ok(flagged('a.js', "  { name: 'M', message: 'Refuse this Ask' },\n"));
  assert.ok(! flagged('a.js', "  { name: 'M', message: 'Ask a person for a link.' },\n"));
  assert.ok(! flagged('a.js', "  { name: 'M', message: 'Then Ask the admin.' },\n"));
  assert.ok(flagged('a.js', "  { name: 'M', message: '3 asks wait' },\n"));
  assert.ok(! flagged('a.js', "  { name: 'M', message: 'Only an agent asks.' },\n"));
});

test('unless and a lookahead keep the legal sense of a word', () => {
  assert.ok(flagged('a.js', "  { name: 'M', message: 'No terms in this glossary yet' },\n"));
  assert.ok(! flagged('a.js', "  { name: 'M', message: 'Terms of Service' },\n"));
  assert.ok(! flagged('a.js', "  { name: 'M', message: 'Tick to agree to the terms.' },\n"));
});

test('an exception is read by its first argument only; a template value is not text; code names are not text', () => {
  assert.ok(! flagged('A.java', '        throw new ValidationException("Bad: " + row.getProperty("folder"));\n'));
  assert.ok(! flagged('a.js', "    { name: 'M', message: `Open ${folder}` },\n"));
  assert.ok(! flagged('a.js', "    { class: 'Long', name: 'folderId', label: 'Shelf' },\n"));
});

test('a String constant is text; a lint-ok on the line or the line above clears it', () => {
  assert.ok(flagged('a.js', "    { name: 'NOPE', type: 'String', value: 'No such folder.' },\n"));
  assert.ok(! flagged('a.js', "    { name: 'M', message: 'No folder' }, // lint-ok: old-word quoted from a person\n"));
  assert.ok(! flagged('a.js', "    // lint-ok: old-word quoted from a person\n    { name: 'M', message: 'No folder' },\n"));
});

test('test files are skipped, and so is what the options skip', () => {
  const line = "    { name: 'EMPTY', message: 'No folder yet' },\n";
  assert.ok(! flagged('src/test/FooTest.js', line));
  assert.ok(! flagged('quotes/q.jrl', 'p({"label":"my folder"})\n', { skip: [ /^quotes\// ] }));
});

test('scanTree reads tracked files under the roots and names file, line, old and new word', (t) => {
  const r = repo(t);
  r.put({
    'src/a/View.js': "foam.CLASS({\n  messages: [ { name: 'T', message: 'Open a folder' } ]\n});\n",
    'src/a/test/ViewTest.js': "  message: 'Open a folder'\n",
    'other/X.js': "  message: 'Open a folder'\n",
    '.gitignore': 'src/ignored/\n',
    'src/ignored/a.jrl': 'p({"title":"a folder"})\n'
  });
  r.git('add', '-A');
  r.put({ 'src/a/Untracked.js': "  message: 'Open a folder'\n" });
  const found = words.scanTree(r.dir, ROWS, { roots: [ 'src' ] });
  assert.deepStrictEqual(found.map((f) => f.file + ':' + f.line), [ 'src/a/View.js:2' ]);
  assert.match(words.format(found[0]), /^src\/a\/View\.js:2: old-word: "folder" is now "shelf" \(was folder\): Open a folder$/);
  assert.strictEqual(words.scanTree(r.dir, ROWS, { roots: [] }).length, 2, 'no roots: the whole repo');
});
