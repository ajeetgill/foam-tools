#!/usr/bin/env node
// private-scan: fails when a file, a file path or a commit message holds a private or project word.
//
//   node scripts/private-scan.js --tree           every tracked file as it is on disk (the default)
//   node scripts/private-scan.js --staged         every staged file as the index holds it (the pre-commit hook)
//   node scripts/private-scan.js --message <file> one commit message (the commit-msg hook)
//   node scripts/private-scan.js --history        every line ever added on any branch, and every commit message
//
// Exit 1 when anything is found, 2 when the outside list is named but missing. Each finding names the row, the
// place and the text.
//
// Two kinds of rows:
// - A shape row is a plain regular expression (an e-mail address, a home folder, a key, an issue id).
// - The word row comes from an outside list, never from this repo: a list here, even hashed, would publish the words.
//   The list is a plain file, one word per line (# starts a comment; a line with a space is two neighbouring words;
//   a line of 4 digits is a port), named by `git config agent-checks.privateWords <file>` or the env var
//   AGENT_CHECKS_PRIVATE_WORDS. With neither, words are not checked. The text is cut into tokens (words, the parts
//   of a camelCase or dotted or hyphenated name, and each pair of neighbouring words); a listed token is a finding.
'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

// The slots where an author's name may stand: the copyright line of the licence, a two-word "name" value in a plugin
// manifest (the author), and the login in front of a repo name of these plugins in a manifest, the marketplace file and the README.
const AUTHOR_SLOTS = [
  { files: /^LICENSE$/, re: /^(\s*Copyright\s+(?:\(c\)\s*)?\d{4}(?:-\d{4})?\s+).*$/i, keep: '$1' },
  { files: /^(?:\.claude-plugin\/marketplace\.json|plugins\/[^/]+\/\.claude-plugin\/plugin\.json)$/, re: /^(\s*"name"\s*:\s*")[^"\s]+(?:\s+[^"\s]+)+(")/, keep: '$1$2' },
  { files: /^(?:README\.md|\.claude-plugin\/marketplace\.json|plugins\/[^/]+\/\.claude-plugin\/plugin\.json)$/, re: /\b[A-Za-z0-9-]+\/(agent-checks|foam-type-check|foam-tools)\b/g, keep: ' $1' }
];

const ROWS = [
  { id: 'id', re: /\b[A-Z]{2}-D?\d+\b/ },
  { id: 'hypothesis', re: /\bH\d{1,3}\b/ },
  { id: 'review-id', re: /\b[A-Z]\d{1,2}-\d+\b/ },
  { id: 'round', re: /\bround \d+\b/i },
  { id: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/ },
  { id: 'home-path', re: /(?:^|[^\w.])\/(?:Users|home)\/\w/ },
  { id: 'secret', re: /\bghp_[A-Za-z0-9_]{6,}|\bsk-[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]+-----/ },
  { id: 'hex-token', re: /\b[0-9a-fA-F]{40}\b/ }
];

/** The word row of a list of plain words (lower case). A 4-digit word is a port. */
function wordRow(words) {
  const list = words.map((w) => w.trim().toLowerCase()).filter(Boolean);
  return { id: 'word', words: new Set(list.filter((w) => ! /^\d{4}$/.test(w))), ports: new Set(list.filter((w) => /^\d{4}$/.test(w))) };
}

/** The words of an outside list file. */
function readWordList(file) {
  return fs.readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean);
}

/** The outside list's file: the env var, else the git setting, else null. Throws when the file named is not there. */
function wordListFile(env = process.env) {
  let file = env.AGENT_CHECKS_PRIVATE_WORDS, from = 'AGENT_CHECKS_PRIVATE_WORDS';
  if ( ! file ) {
    try { file = execFileSync('git', [ 'config', '--get', 'agent-checks.privateWords' ], { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
    catch (x) { file = ''; }   // not set: words are not checked
    from = 'git config agent-checks.privateWords';
  }
  if ( ! file ) return null;
  if ( ! fs.existsSync(file) ) throw new Error(`${from} names ${file}, which does not exist`);
  return file;
}

/** Every token of one line, as { kind, value } pairs. */
function tokensOf(line) {
  const out = [];
  const words = [];
  for ( const compound of line.match(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g) || [] ) {
    if ( compound.includes('-') ) out.push({ kind: 'word', value: compound });
    for ( const part of compound.split('-') ) {
      out.push({ kind: 'word', value: part });
      // camelCase and runs of capitals: FooView -> Foo, View; ABCView -> ABC, View
      const pieces = part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) || [];
      if ( pieces.length > 1 ) pieces.forEach((p) => out.push({ kind: 'word', value: p }));
      words.push(...( pieces.length ? pieces : [ part ] ));
    }
  }
  for ( let i = 0 ; i + 1 < words.length ; i++ ) out.push({ kind: 'pair', value: words[i] + ' ' + words[i + 1] });
  for ( const m of line.matchAll(/(?<!\d|\d\.)(\d{4})(?!\d|\.\d)/g) ) out.push({ kind: 'port', value: m[1] });
  return out;
}

// The line with each author slot of this file emptied: the one place an author's name may stand.
function withoutAuthorSlots(line, place) {
  return AUTHOR_SLOTS.reduce((l, slot) => slot.files.test(place) ? l.replace(slot.re, slot.keep) : l, line);
}

const listed = (row, t) => t.kind === 'port' ? row.ports.has(t.value) : row.words.has(t.value.toLowerCase());

/** The rows one line breaks, as row ids. */
function rowsBroken(line, place, rows) {
  const hit = [];
  for ( const row of rows ) {
    if ( row.re ) { if ( row.re.test(line) ) hit.push(row.id); continue; }
    if ( tokensOf(withoutAuthorSlots(line, place)).some((t) => listed(row, t)) ) hit.push(row.id);
  }
  return hit;
}

/**
 * Findings in files, in `git log -p` output, and in commit messages.
 *   files: [{ path, text }]   history: the text of `git log -p -U0` (see historyText)   messages: [{ commit, text }]
 * Returns [{ id, place, line, text }]; place is a file path or "commit message <hash>".
 */
function privateScan({ files = [], history = '', messages = [] }, rows = ROWS) {
  const out = [];
  const add = (place, line, text) => rowsBroken(text, place, rows).forEach((id) => out.push({ id, place, line, text: text.trim().slice(0, 160) }));
  for ( const f of files ) {
    add(f.path, 0, f.path);
    f.text.split('\n').forEach((l, i) => add(f.path, i + 1, l));
  }
  for ( const m of messages ) m.text.split('\n').forEach((l, i) => { if ( ! /^#/.test(l) ) add('commit message ' + m.commit, i + 1, l); });
  out.push(...historyFindings(history, rows));
  // the same line found through two commits (a branch and its merge) is one finding
  const seen = new Set();
  return out.filter((f) => { const k = f.id + '\0' + f.place + '\0' + f.text; return seen.has(k) ? false : seen.add(k); });
}

// Only added lines and file names are read: a line a commit removes was an added line of an earlier commit.
function historyFindings(history, rows) {
  const out = [];
  let file = null, line = 0;
  for ( const l of history.split('\n') ) {
    let m;
    if ( ( m = /^\+\+\+ b\/(.*)$/.exec(l) ) ) {
      file = m[1];
      rowsBroken(file, file, rows).forEach((id) => out.push({ id, place: file, line: 0, text: file }));
      continue;
    }
    if ( ( m = /^@@ -\S+ \+(\d+)/.exec(l) ) ) { line = +m[1]; continue; }
    if ( file && l.startsWith('+') ) {
      rowsBroken(l.slice(1), file, rows).forEach((id) => out.push({ id, place: file, line, text: l.slice(1).trim().slice(0, 160) }));
      line++;
    }
  }
  return out;
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 30 });
const isBinary = (text) => text.includes('\0');

function trackedFiles() {
  return git('ls-files', '-z').split('\0').filter(Boolean).filter((p) => fs.existsSync(p) && fs.statSync(p).isFile())
    .map((p) => ( { path: p, text: fs.readFileSync(p, 'utf8') } )).filter((f) => ! isBinary(f.text));
}

function stagedFiles() {
  return git('diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR').split('\0').filter(Boolean)
    .map((p) => ( { path: p, text: git('show', ':' + p) } )).filter((f) => ! isBinary(f.text));
}

// The patch text of every commit on every branch, with no author or date lines (they are metadata, not content).
function historyText() {
  return git('log', '--all', '-p', '-U0', '--no-color', '--diff-merges=first-parent', '--format=');
}

function commitMessages() {
  return git('log', '--all', '--format=%h%x1f%B%x1e').split('\x1e').map((s) => s.replace(/^\n/, '')).filter(Boolean)
    .map((s) => { const [ commit, text ] = s.split('\x1f'); return { commit, text: text || '' }; });
}

function main(argv) {
  const mode = argv[0] || '--tree';
  let input;
  if ( mode === '--tree' ) input = { files: trackedFiles() };
  else if ( mode === '--staged' ) input = { files: stagedFiles() };
  else if ( mode === '--message' ) input = { messages: [ { commit: '(new)', text: fs.readFileSync(argv[1], 'utf8') } ] };
  else if ( mode === '--history' ) input = { history: historyText(), messages: commitMessages() };
  else { console.error('usage: private-scan.js [--tree | --staged | --message <file> | --history]'); return 2; }
  let rows = ROWS;
  try {
    const file = wordListFile();
    if ( file ) rows = [ wordRow(readWordList(file)), ...ROWS ];
  } catch (x) { console.error('private-scan: ' + x.message); return 2; }
  const findings = privateScan(input, rows);
  findings.forEach((f) => console.log(`${f.place}${f.line ? ':' + f.line : ''}: ${f.id}: ${f.text}`));
  console.log(`private-scan ${mode}: ${findings.length} findings`);
  return findings.length ? 1 : 0;
}

module.exports = { privateScan, wordRow, readWordList, wordListFile, tokensOf, ROWS };

if ( require.main === module ) process.exitCode = main(process.argv.slice(2));
