// The private scan: one planted case and one near miss per word class, then the CLI over a real git repo.
// The private words are never in this repo: the scan reads them from an outside list. These tests use made-up
// words and made-up shape values; no value in this file is a real private one.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const { privateScan, wordRow, readWordList, ROWS } = require('../private-scan.js');
const CLI = path.join(__dirname, '..', 'private-scan.js');

// A made-up outside list, in the shape of the real one.
const MADE_UP = [ wordRow([ 'zebrafish', 'blue-moon', 'silver lake', 'jane roe', 'janeroe9', '5123' ]) ];
const ids = (text, file = 'notes.md') => privateScan({ files: [ { path: file, text } ] }, [ ...MADE_UP, ...ROWS ]).map((f) => f.id);

test('a word is caught case-insensitively and by whole word only', () => {
  assert.deepStrictEqual(ids('Open the Zebrafish first.'), [ 'word' ]);
  assert.deepStrictEqual(ids('open the ZEBRAFISH first'), [ 'word' ]);
  assert.deepStrictEqual(ids('zebrafishing and zebrafishes'), []);
});

test('a word is caught inside camelCase, a dotted package, a hyphen compound and as a two-word name', () => {
  assert.deepStrictEqual(ids('class ZebrafishController {}', 'a.js'), [ 'word' ]);
  assert.deepStrictEqual(ids('package: com.zebrafish.app', 'a.js'), [ 'word' ]);
  assert.deepStrictEqual(ids('the zebrafish-data folder', 'a.js'), [ 'word' ]);
  assert.deepStrictEqual(ids('the blue-moon branch', 'a.js'), [ 'word' ]);
  assert.deepStrictEqual(ids('a Silver  Lake map', 'a.js'), [ 'word' ]);
  assert.deepStrictEqual(ids('the blue sky and a moon, a silver spoon, a lake', 'a.js'), []);
});

test('an issue id is caught by its shape; a standard number with a longer prefix is not', () => {
  assert.deepStrictEqual(ids('see QZ' + '-12 for it'), [ 'id' ]);
  assert.deepStrictEqual(ids('see QZ' + '-D9 for it'), [ 'id' ]);
  assert.deepStrictEqual(ids('meets ISO-9001 and UTF-8, a-12 and Q-3'), []);
});

test('a hypothesis number is caught; an HTML heading is not', () => {
  assert.deepStrictEqual(ids('this is H' + '412 again'), [ 'hypothesis' ]);
  assert.deepStrictEqual(ids("el.start('h1').add(title)"), []);
});

test('a review-row id is caught; a version is not', () => {
  assert.deepStrictEqual(ids('found in Q7' + '-31'), [ 'review-id' ]);
  assert.deepStrictEqual(ids('needs v2-3 or utf-8'), []);
});

test('a round number is caught; other uses of the word are not', () => {
  assert.deepStrictEqual(ids('since round' + ' 47 the rule warns'), [ 'round' ]);
  assert.deepStrictEqual(ids('a round-trip, rounded to 9 places, around 9 people'), []);
});

test('any e-mail address is caught; a scoped package is not', () => {
  assert.deepStrictEqual(ids('mail a' + '@' + 'b.co'), [ 'email' ]);
  assert.deepStrictEqual(ids('npm i @types/node'), []);
});

test('a home folder path is caught; a system path is not', () => {
  assert.deepStrictEqual(ids('at /' + 'Users/x/code'), [ 'home-path' ]);
  assert.deepStrictEqual(ids('at /' + 'home/x/code'), [ 'home-path' ]);
  assert.deepStrictEqual(ids('at /usr/local/bin and src/home/x'), []);
});

test('a listed port is caught, also before a full stop; another number is not', () => {
  assert.deepStrictEqual(ids('on :5123'), [ 'word' ]);
  assert.deepStrictEqual(ids('it runs on 5123.'), [ 'word' ]);
  assert.deepStrictEqual(ids('on :8080, 51234, 5123.5 and 1.5123'), []);
});

test('things that look like secrets are caught; near misses are not', () => {
  assert.deepStrictEqual(ids('token ' + 'ghp' + '_abcdefghij12'), [ 'secret' ]);
  assert.deepStrictEqual(ids('key ' + 'sk' + '-abcdefghijklmnop1234'), [ 'secret' ]);
  assert.deepStrictEqual(ids('-----' + 'BEGIN OPENSSH PRIVATE KEY' + '-----'), [ 'secret' ]);
  assert.deepStrictEqual(ids('x = "' + 'ab12'.repeat(10) + '"'), [ 'hex-token' ]);
  assert.deepStrictEqual(ids('the ghp prefix, a task-list, BEGIN here, ' + 'ab12'.repeat(9) + 'abc'), []);
});

test('an author name is allowed only in its slot: the copyright line of LICENSE and the name in a plugin manifest', () => {
  assert.deepStrictEqual(ids('by Jane Roe', 'README.md'), [ 'word' ]);
  assert.deepStrictEqual(ids('Copyright 2026 Jane Roe', 'LICENSE'), []);
  assert.deepStrictEqual(ids('by Jane Roe', 'LICENSE'), [ 'word' ]);
  assert.deepStrictEqual(ids('    "name": "Jane Roe"', 'plugins/x/.claude-plugin/plugin.json'), []);
  assert.deepStrictEqual(ids('    "name": "Jane Roe"', '.claude-plugin/marketplace.json'), []);
  assert.deepStrictEqual(ids('"name": "Jane Roe"', 'plugins/x/package.json'), [ 'word' ]);
  assert.deepStrictEqual(ids('  "description": "the zebrafish rules"', 'plugins/x/.claude-plugin/plugin.json'), [ 'word' ], 'other listed words in a manifest are caught');
  assert.deepStrictEqual(ids('  "name": "zebrafish"', 'plugins/x/.claude-plugin/plugin.json'), [ 'word' ], 'a one-word name is a plugin name, not an author');
});

test('the GitHub login is allowed only in front of the repo name in the README; anywhere else it is caught', () => {
  assert.deepStrictEqual(ids('/plugin marketplace add janeroe9/agent-checks', 'README.md'), []);
  assert.deepStrictEqual(ids('git clone https://github.com/janeroe9/agent-checks.git', 'README.md'), []);
  assert.deepStrictEqual(ids('/plugin marketplace add janeroe9/foam-type-check', 'README.md'), []);
  assert.deepStrictEqual(ids('/plugin marketplace add janeroe9/foam-tools', 'README.md'), []);
  assert.deepStrictEqual(ids('"repo": "janeroe9/foam-type-check"', '.claude-plugin/marketplace.json'), []);
  assert.deepStrictEqual(ids('"owner": "janeroe9"', '.claude-plugin/marketplace.json'), [ 'word' ]);
  assert.deepStrictEqual(ids('ask janeroe9 first', 'README.md'), [ 'word' ]);
  assert.deepStrictEqual(ids('see janeroe9/other-repo', 'README.md'), [ 'word' ]);
  assert.deepStrictEqual(ids('add janeroe9/agent-checks', 'docs/setup.md'), [ 'word' ]);
  assert.deepStrictEqual(ids('add janeroe9/agent-checks by Jane Roe', 'README.md'), [ 'word' ]);
  assert.deepStrictEqual(ids('"repository": "https://github.com/janeroe9/agent-checks"', 'plugins/x/.claude-plugin/plugin.json'), []);
});

test('a file path is scanned as well as its text', () => {
  assert.deepStrictEqual(ids('plain', 'docs/zebrafish.md'), [ 'word' ]);
});

test('the shipped table holds shapes only: no word list and no hashes, and it finds nothing in plain text', () => {
  const have = new Set(ROWS.map((r) => r.id));
  for ( const id of [ 'id', 'hypothesis', 'review-id', 'round', 'email', 'home-path', 'secret', 'hex-token' ] ) assert.ok(have.has(id), id);
  for ( const row of ROWS ) assert.ok(row.re instanceof RegExp && ! row.hashes && ! row.words, row.id);
  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /createHash|\b[0-9a-f]{16}\b/, 'no hashed word list in the scan');
  assert.deepStrictEqual(privateScan({ files: [ { path: 'a.md', text: 'A plain sentence about checks, rules and commits.' } ] }), []);
});

test('the outside list: one word per line, # comments and blank lines skipped, case kept out', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'words-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'words.txt');
  fs.writeFileSync(file, '# made up\nZebrafish\n\n  silver lake  # a pair\n5123\n');
  assert.deepStrictEqual(readWordList(file), [ 'zebrafish', 'silver lake', '5123' ]);
});

// ---- the CLI, in a throwaway git repo, with the shipped table and made-up shape values ----
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-scan-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Jane Roe');
  git('config', 'user.email', 'x' + '@' + 'example.com');     // author lines are metadata: never scanned
  git('config', 'core.hooksPath', '/dev/null');
  return { dir, git, put: (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
}
// The outside list is off unless a test names one: the env var is cleared, and the temp repo has no git setting.
const run = (dir, ...a) => {
  const env = { ...process.env, ...( typeof a[a.length - 1] === 'object' ? a.pop() : {} ) };
  if ( env.AGENT_CHECKS_PRIVATE_WORDS === undefined ) delete env.AGENT_CHECKS_PRIVATE_WORDS;
  return spawnSync('node', [ CLI, ...a ], { cwd: dir, encoding: 'utf8', env });
};

test('--tree passes a clean tree and fails a planted value; --history also finds one an old commit removed and one in a message', (t) => {
  const r = repo(); t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.put('a.md', 'clean\n');
  r.git('add', 'a.md'); r.git('commit', '-q', '-m', 'start');
  assert.strictEqual(run(r.dir, '--tree').status, 0);
  assert.strictEqual(run(r.dir, '--history').status, 0, run(r.dir, '--history').stdout);
  r.put('a.md', 'clean\nsee /' + 'home/x/notes\n');
  r.git('add', 'a.md'); r.git('commit', '-q', '-m', 'add it');
  assert.strictEqual(run(r.dir, '--tree').status, 1);
  r.put('a.md', 'clean\n');
  r.git('add', 'a.md'); r.git('commit', '-q', '-m', 'drop it, see Q7' + '-31');
  const tree = run(r.dir, '--tree');
  assert.strictEqual(tree.status, 0, tree.stdout);
  const hist = run(r.dir, '--history');
  assert.strictEqual(hist.status, 1, hist.stdout);
  assert.match(hist.stdout, /a\.md:2: home-path/);
  assert.match(hist.stdout, /commit message [0-9a-f]{7,}:1: review-id/);
  assert.doesNotMatch(hist.stdout, /email|hex-token/, 'author lines and commit hashes are not scanned');
});

test('--staged reads what the index holds, not the working tree', (t) => {
  const r = repo(); t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.put('a.md', 'clean\n'); r.git('add', 'a.md'); r.git('commit', '-q', '-m', 'start');
  r.put('a.md', 'see QZ' + '-12 said\n'); r.git('add', 'a.md');
  r.put('a.md', 'clean again\n');
  const x = run(r.dir, '--staged');
  assert.strictEqual(x.status, 1, x.stdout);
  assert.match(x.stdout, /a\.md:1: id/);
});

test('--message reads a commit message file, and comment lines are skipped', (t) => {
  const r = repo(); t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.put('msg', 'SCAN: a plain message\n# On branch H' + '412\n'); r.put('bad', 'SCAN: about H' + '412\n');
  assert.strictEqual(run(r.dir, '--message', path.join(r.dir, 'msg')).status, 0);
  assert.strictEqual(run(r.dir, '--message', path.join(r.dir, 'bad')).status, 1);
});

test('the outside list is read from the git setting or the env var; with neither the words are not checked', (t) => {
  const r = repo(); t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  const list = path.join(r.dir, '..', path.basename(r.dir) + '-words.txt');
  t.after(() => fs.rmSync(list, { force: true }));
  fs.writeFileSync(list, '# made up\nzebrafish\n');
  r.put('a.md', 'the Zebrafish notes\n'); r.git('add', 'a.md'); r.git('commit', '-q', '-m', 'start');
  const none = run(r.dir, '--tree');
  assert.strictEqual(none.status, 0, none.stdout + none.stderr);
  assert.strictEqual(none.stderr, '', 'a missing setting is quiet');
  const byEnv = run(r.dir, '--tree', { AGENT_CHECKS_PRIVATE_WORDS: list });
  assert.strictEqual(byEnv.status, 1, byEnv.stdout);
  assert.match(byEnv.stdout, /a\.md:1: word: the Zebrafish notes/);
  r.git('config', 'agent-checks.privateWords', list);
  const byGit = run(r.dir, '--tree');
  assert.strictEqual(byGit.status, 1, byGit.stdout);
  const msg = path.join(r.dir, 'msg'); fs.writeFileSync(msg, 'SCAN: about zebrafish\n');
  assert.strictEqual(run(r.dir, '--message', msg).status, 1, 'commit messages too');
});

test('a setting that names a missing file fails loud', (t) => {
  const r = repo(); t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.put('a.md', 'clean\n'); r.git('add', 'a.md'); r.git('commit', '-q', '-m', 'start');
  const x = run(r.dir, '--tree', { AGENT_CHECKS_PRIVATE_WORDS: path.join(r.dir, 'no-such-list.txt') });
  assert.strictEqual(x.status, 2, x.stdout + x.stderr);
  assert.match(x.stderr, /no-such-list\.txt/);
  r.git('config', 'agent-checks.privateWords', path.join(r.dir, 'gone.txt'));
  const y = run(r.dir, '--tree');
  assert.strictEqual(y.status, 2, y.stdout + y.stderr);
  assert.match(y.stderr, /agent-checks\.privateWords.*gone\.txt/);
});
