// Reading a change out of git: the lines it adds, the files it renames, and each file's text before and after.
//   range: { staged: true }           what the next commit holds (the index against HEAD)
//          { base, head }             between two revisions
//          { base }                   a revision against the working tree
//          {}                         HEAD against the working tree
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** A reader for one change in the repo at `root`. `exclude`: folders left out of the diff. */
function readChange(root, range = {}, exclude = []) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: [ 'ignore', 'pipe', 'ignore' ] });
  const diffRange = range.staged ? [ '--cached' ] : range.head ? [ range.base, range.head ] : [ range.base || 'HEAD' ];
  const baseRef = range.staged ? 'HEAD' : range.base || 'HEAD';
  const renamedFrom = {};

  // A renamed or moved file is checked at its new path; rename detection keeps only its changed lines.
  function changes() {
    const diff = git('diff', '-U0', '--no-color', '--diff-filter=AMR', ...diffRange, '--', '.', ...exclude.map((e) => ':(exclude)' + e));
    const out = [], removed = {};
    let file = null, line = 0, from = null;
    diff.split('\n').forEach((l) => {
      let m;
      if ( l.startsWith('diff --git ') ) { from = null; return; }
      if ( ( m = /^rename from (.*)$/.exec(l) ) ) { from = unquote(m[1]); return; }
      // git ends a name that has a space in it with a tab
      if ( ( m = /^\+\+\+ b\/(.*)$/.exec(l) ) ) { file = m[1].replace(/\t$/, ''); if ( from ) renamedFrom[file] = from; return; }
      if ( ( m = /^@@ -\S+ \+(\d+)/.exec(l) ) ) { line = +m[1]; return; }
      if ( file && l.startsWith('-') && ! l.startsWith('---') ) ( removed[file] ??= new Set() ).add(sameLine(l.slice(1)));
      if ( file && l.startsWith('+') && ! l.startsWith('+++') ) { out.push({ file, line, text: l.slice(1) }); line++; }
    });
    // a line the same diff also removes (same text apart from indent and method header) only moved
    out.forEach((a) => { a.moved = !! removed[a.file]?.has(sameLine(a.text)); });
    return out;
  }

  function readAtBase(f) {
    try { return git('show', baseRef + ':' + f); } catch (x) { return null; }
  }
  function readAtHead(f) {
    try {
      if ( range.head ) return git('show', range.head + ':' + f);
      // --staged (the commit hook) reads what will be committed: the index, not unstaged edits
      if ( range.staged ) return git('show', ':' + f);
      return fs.readFileSync(path.join(root, f), 'utf8');
    } catch (x) { return null; }
  }
  function listAtHead() {
    return ( range.head ? git('ls-tree', '-r', '--name-only', range.head) : git('ls-files') ).split('\n').filter(Boolean);
  }

  return {
    added: changes(),
    renamedFrom,
    readAtBase,
    readAtHead,
    // a renamed file's text at the base under its old name: what the line rows compare with
    readOldText: (f) => readAtBase(renamedFrom[f] || f),
    listAtHead,
    git
  };
}

// git quotes a name with a special character in a rename header: "a\tb"
function unquote(n) { return /^".*"$/.test(n) ? JSON.parse(n) : n; }

// A line's text without what a re-indent or a method rewrite changes: white space, `code: ` before a function,
// and a method's name (`function foo(` -> `function(`).
function sameLine(text) {
  return text.trim().replace(/^code:\s*/, '').replace(/\bfunction\s+\w+\s*\(/, 'function(').replace(/\s+/g, ' ');
}

// How many lines of a text a pattern matches: a `grows` row compares the file now with the file before.
function matchingLines(re, text) { return ( text || '' ).split('\n').filter((l) => re.test(l)).length; }

// Lines, the last one counted even without a closing newline (wc -l would miss it).
function lineCount(text) { return text.split('\n').length - ( text === '' || text.endsWith('\n') ? 1 : 0 ); }

module.exports = { readChange, unquote, sameLine, matchingLines, lineCount };
