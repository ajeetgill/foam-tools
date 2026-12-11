// The Stop engine: checks the agent's last message when a turn ends, against the stop rows of every pack.
// Narrow on purpose: a false alarm costs more than a miss.
//
// A stop row:
//   { id, kind: 'gate', re }                        a real decision for a person: the message passes
//   { id, kind: 'ask', re, also?, unless?, level: 'warn' | 'block', reason?, order?, after?(input, facts, text) }
//                                                   a needless ask: logged as a warning, or blocked with the reason
//   { id, kind: 'note', check(text, facts, input) -> '' | detail, level: 'warn' }
//                                                   a warning about the message as a whole (its code blocks, say);
//                                                   read only when nothing else fired, so it never hides a block
// Gates and asks read the prose only, and only when the message asks something. Asks are tried by `order`
// (default 50; the generic rows use 10 and 90), so a repo's block row can sit between them.
// `after` runs when its ask matched: true keeps the result; anything else passes, under the rule name it returns.
'use strict';
const fs = require('node:fs');

/** Prose only: code blocks, inline code and links taken out, so a `?` in a URL or a regex is not a question. */
const proseOf = (text) => ( text || '' ).replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');

/** The last text the assistant wrote in a transcript (JSONL), or ''. */
function lastAssistantText(file) {
  let lines;
  try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch (e) { return ''; }
  for ( let i = lines.length - 1 ; i >= 0 ; i-- ) {
    let r; try { r = JSON.parse(lines[i]); } catch (e) { continue; }
    if ( r.type !== 'assistant' || ! r.message ) continue;
    const c = r.message.content;
    const text = ( Array.isArray(c) ? c : [ { type: 'text', text: c } ] ).filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
    if ( text.trim() ) return text;
  }
  return '';
}

/** Does the message ask a person something? A `?` in the last lines, or a "say go" style close. */
function asksSomeone(prose) {
  const tail = prose.split('\n').map((l) => l.trim()).filter(Boolean).slice(-8).join('\n');
  return /\?(\s|\*|\)|"|$)/.test(tail) || /\bsay\W{0,3}(go|yes|push)\b|\bshall I\b|\bwant me to\b/i.test(tail);
}

const byOrder = (a, b) => ( a.order ?? 50 ) - ( b.order ?? 50 );

/** { result, rule, reason? } for a message, from the gate and ask rows. */
function checkText(text, rows) {
  const prose = proseOf(text);
  if ( ! prose.trim() ) return { result: 'pass', rule: 'no-message' };
  if ( ! asksSomeone(prose) ) return { result: 'pass', rule: 'no-question' };
  for ( const g of rows.filter((r) => r.kind === 'gate') ) if ( g.re.test(prose) ) return { result: 'pass', rule: 'gate:' + g.id };
  const asks = rows.filter((r) => r.kind === 'ask').sort(byOrder);   // sort is stable: pack order breaks ties
  for ( const a of asks ) {
    if ( ! a.re.test(prose) || ( a.also && ! a.also.test(prose) ) || ( a.unless && a.unless.test(prose) ) ) continue;
    return a.level === 'block' ? { result: 'block', rule: a.id, reason: a.reason } : { result: 'warn', rule: a.id };
  }
  return { result: 'pass', rule: 'no-rule' };
}

/**
 * The verdict for one Stop hook input. config: from lib/config.js (its stopRows). facts: outside answers for
 * the rows (and readLast, to read the message), passed in by tests.
 */
function checkStop(input, config, facts = {}) {
  if ( input.stop_hook_active ) return { result: 'pass', rule: 'stop_hook_active' };
  const rows = config.stopRows || [];
  const text = ( facts.readLast || lastAssistantText )(input.transcript_path || '');
  const r = checkText(text, rows);
  const row = rows.find((x) => x.id === r.rule && x.kind === 'ask');
  if ( row && row.after ) {
    const kept = row.after(input, facts, text);
    if ( kept !== true ) return { result: 'pass', rule: typeof kept === 'string' ? kept : 'after:' + row.id };
  }
  if ( r.result !== 'pass' ) return r;
  for ( const n of rows.filter((x) => x.kind === 'note') ) {
    const detail = n.check(text, facts, input);
    if ( detail ) return { result: n.level || 'warn', rule: n.id, detail };
  }
  return r;
}

module.exports = { checkStop, checkText, lastAssistantText, asksSomeone, proseOf };
