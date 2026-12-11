// The rule engine: walks every line row over every added line and every file row over every touched file.
// It never looks at a rule's id except to print it and to honour `// lint-ok: <id> <why>`.
//
// A line row: { id, files(path), re, skip?, when?(text, match, ctx, file, line), warn?, firstInFile?, grows?, moved?, why }
//   skip         a pattern: a line that also matches it is left
//   when         a test after the match: false leaves the line
//   firstInFile  only the first match in a file counts (a file whose old text matched is left)
//   grows        only a file whose count of matching lines went up counts
//   moved        a line that only moved (re-indented, same text removed elsewhere in the diff) is not new
// A file row: { id, check(file, text, ctx), warn?, why } -> false | true | a detail string | [{ line, text, why?, id?, warn? }]
//   an item of the list may name its own id, level and why (a row that runs a whole rule set, such as a CSS audit)
// A finding: `<file>:<line>: <id>[ (warning)]: <why>` and the line under it.
'use strict';
const { readChange, matchingLines, lineCount } = require('./diff.js');

/** Findings for one change. range: see lib/diff.js. config: from lib/config.js. */
function runChecks({ root, range = {}, config }) {
  const change = readChange(root, range, config.options.exclude || []);
  const memo = new Map();
  const ctx = {
    root,
    config,
    options: config.options,
    added: change.added,
    read: change.readAtHead,
    // the file's text at the base ('' when it is new there)
    before: (f) => change.readAtBase(f) || '',
    readOld: change.readOldText,
    list: change.listAtHead,
    addedIn: (f) => change.added.filter((a) => a.file === f).map((a) => a.text),
    git: change.git,
    // a value a row computes once per run (a file list, a parsed index)
    memo: (key, make) => memo.has(key) ? memo.get(key) : memo.set(key, make()).get(key)
  };
  const findings = [];
  change.added.forEach((a) => config.lineRows.forEach((row) => {
    const f = lineFinding(row, a, ctx);
    if ( f ) findings.push(f);
  }));
  [ ...new Set(change.added.map((a) => a.file)) ].forEach((file) => {
    const text = ctx.read(file);
    if ( text == null ) return;
    config.fileRows.forEach((row) => findings.push(...fileFindings(row, file, text, ctx)));
  });
  return { findings, added: change.added.length };
}

function lineFinding(row, { file, line, text, moved }, ctx) {
  if ( ! row.files(file, ctx) || ( moved && row.moved ) ) return null;
  const m = row.re.exec(text);
  if ( ! m ) return null;
  if ( row.skip && row.skip.test(text) ) return null;
  if ( row.when && ! row.when(text, m, ctx, file, line) ) return null;
  if ( new RegExp('lint-ok:\\s*' + escape(row.id) + '[ \\t]+[A-Za-z0-9]').test(text) ) return null;
  const bare = new RegExp('lint-ok:\\s*' + escape(row.id)).test(text) ? ' (`lint-ok` needs a reason after the rule name)' : '';
  if ( row.firstInFile && row.re.test(ctx.readOld(file) || '') ) return null;
  if ( row.grows && matchingLines(row.re, ctx.read(file)) <= matchingLines(row.re, ctx.readOld(file)) ) return null;
  return `${file}:${line}: ${label(row)}: ${row.why}${bare}\n    ${text.trim().slice(0, 160)}`;
}

function fileFindings(row, file, text, ctx) {
  const hit = row.check(file, text, ctx);
  if ( ! hit ) return [];
  if ( Array.isArray(hit) ) return hit.map((h) => {
    const item = { id: h.id || row.id, warn: h.warn === undefined ? row.warn : h.warn };
    return `${file}:${h.line}: ${label(item)}: ${h.why || row.why}\n    ${String(h.text).trim().slice(0, 160)}`;
  });
  return [ `${file}: ${label(row)}: ${row.why}${typeof hit === 'string' ? '\n    ' + hit : ''}` ];
}

const label = (row) => row.id + ( row.warn ? ' (warning)' : '' );
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isError = (finding) => ! / \(warning\): /.test(finding.split('\n')[0]);

// Helpers that packs share.
const isTest = (f) => /(^|\/)tests?\/|Test\.(js|java|ts)$|\.test\.m?[jt]s$/.test(f);

// A wait whose own line starts a loop before it, or that sits one or two lines under a loop's head, is a poll.
function inLoop(text, at, file, line) {
  if ( /\b(?:for|while)\s*\(/.test(text.slice(0, at)) ) return true;
  const lines = ( file || '' ).split('\n');
  for ( let k = line - 2 ; k >= Math.max(0, line - 3) ; k-- )
    if ( /^\s*(?:\}\s*)?(?:for|while)\s*\(|^\s*do\s*\{/.test(lines[k] || '') ) return true;
  return false;
}

module.exports = { runChecks, isError, isTest, inLoop, lineCount };
