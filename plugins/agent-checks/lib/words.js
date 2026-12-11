// One word per thing in what people read. A row names an old word and the word that replaced it:
//   { old, new, re (global), nounOnly?, unless? }
//   nounOnly  only the noun counts ("3 asks wait", "Refuse this Ask"), not the verb ("an agent asks")
//   unless    a text that also matches this keeps the word (the legal "agree to the terms")
//
// Only text a person reads is checked: a `message:`, `label:`, `toolTip:`, `meaning:`, `title:`, `plural:` or
// `browseTitle:` string, a String constant's `value:`, a journal's "label", "description", "title", "browseTitle",
// "summary", "text", "body" or "message", and the strings of an `Exception(...)`'s first argument (not a call inside
// it). A template's `${...}` is a value, not text. Code names are never text, so they never match. Only files git
// tracks are read; test files are skipped.
// A line that is right on purpose carries `// lint-ok: old-word <why>` (on it or on the line above).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SKIP = [ /(^|\/)tests?\//, /Test\.(js|java)$/, /(^|\/)node_modules\// ];

const STR = "(['\"`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1";
const JS_KEY = new RegExp('\\b(?:message|label|toolTip|meaning|title|plural|browseTitle)\\s*:\\s*' + STR, 'g');
const JRL_KEY = /"(?:label|description|title|browseTitle|summary|text|body|message)"\s*:\s*"((?:\\.|[^"\\])*)"/g;
const STRING_VALUE = new RegExp('\\bvalue\\s*:\\s*' + STR);

// The texts a person reads on one line.
function textsOf(line) {
  const out = [];
  let m;
  JS_KEY.lastIndex = 0; while ( ( m = JS_KEY.exec(line) ) ) out.push(m[2]);
  JRL_KEY.lastIndex = 0; while ( ( m = JRL_KEY.exec(line) ) ) out.push(m[1]);
  if ( /\btype\s*:\s*['"]String['"]/.test(line) && ( m = STRING_VALUE.exec(line) ) ) out.push(m[2]);
  const ex = line.indexOf('Exception(');
  if ( ex !== -1 ) out.push(...firstArgStrings(line, ex + 'Exception('.length));
  return out.map((s) => s.replace(/\$\{[^}]*\}/g, ' '));
}

// The "..." literals of the argument that starts at line[from], up to its ',' or ')': a string inside a call within
// it (row.getProperty("name")) is a key, not text.
function firstArgStrings(line, from) {
  const out = [];
  let depth = 0;
  for ( let i = from ; i < line.length ; i++ ) {
    const c = line[i];
    if ( c === '"' ) {
      let j = i + 1, s = '';
      while ( j < line.length && line[j] !== '"' ) { if ( line[j] === '\\' ) s += line[j++]; s += line[j++]; }
      if ( depth === 0 ) out.push(s);
      i = j;
    } else if ( c === '(' ) depth++;
    else if ( c === ')' ) { if ( depth === 0 ) break; depth--; }
    else if ( c === ',' && depth === 0 ) break;
  }
  return out;
}

// Which "ask" is the noun. Capital "Asks": always. Capital "Ask": not at the start of a sentence, and not before a
// word a verb takes ("Then Ask the admin", "or Ask again"). Lowercase "ask"/"asks": only after a number or a word
// that comes before a noun ("3 asks wait", "the asks"); "an agent asks" is the verb.
const VERB_NEXT = /^\s+(?:a|an|the|again|them|him|her|your|their|someone|who|if|for|to)\b/;
const NOUN_BEFORE = /(?:^|\s)(?:\d+|the|this|these|those|your|my|its|their|our|no|open|all|one|each|every)\s+$/i;
function isNoun(text, index, match) {
  if ( /^[A-Z].*s$/.test(match) ) return true;
  const before = text.slice(0, index), after = text.slice(index + match.length);
  if ( /^[A-Z]/.test(match) ) {
    const b = before.trimEnd();
    return ! ( b === '' || /[.!?:;(—]$/.test(b) || VERB_NEXT.test(after) );
  }
  return NOUN_BEFORE.test(before);
}

function oldWordsIn(text, rows) {
  const hits = [];
  rows.forEach((w) => {
    w.re.lastIndex = 0;
    let m;
    while ( ( m = w.re.exec(text) ) ) {
      if ( w.nounOnly && ! isNoun(text, m.index, m[0]) ) continue;
      if ( w.unless && w.unless.test(text) ) continue;
      hits.push({ word: w, match: m[0] });
      if ( ! w.re.global ) break;
    }
  });
  return hits;
}

const skipped = (file, skip = []) => [ ...SKIP, ...skip ].some((re) => re.test(file));

/** Findings in one file's text: { file, line, word, match, text }. options: { skip: [RegExp] } */
function scanText(file, text, rows, options = {}) {
  if ( ! rows.length || skipped(file, options.skip) ) return [];
  const lines = text.split('\n');
  const found = [];
  lines.forEach((line, i) => {
    if ( /lint-ok:\s*old-word/.test(line) || ( i > 0 && /lint-ok:\s*old-word/.test(lines[i - 1]) ) ) return;
    textsOf(line).forEach((t) => oldWordsIn(t, rows).forEach((h) => found.push({ file, line: i + 1, word: h.word, match: h.match, text: t })));
  });
  return found;
}

// The files git tracks under the roots (a commit hook's copy of the index too: git reads GIT_INDEX_FILE).
function trackedFiles(root, options) {
  const out = execFileSync('git', [ 'ls-files', '-z', '--', ...( options.roots || [] ) ], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter((f) => /\.(js|jrl|java)$/.test(f) && ! skipped(f, options.skip));
}

/** Findings over every tracked file under options.roots (none: the whole repo). */
function scanTree(root, rows, options = {}) {
  if ( ! rows.length ) return [];
  const found = [];
  trackedFiles(root, options).forEach((f) => {
    let text;
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch (x) { return; } // deleted, not yet staged
    found.push(...scanText(f, text, rows, options));
  });
  return found;
}

function format(f) {
  return f.file + ':' + f.line + ': old-word: "' + f.match + '" is now "' + f.word.new + '" (was ' + f.word.old + '): ' + f.text;
}

module.exports = { scanText, scanTree, format };
