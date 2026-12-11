// lib/stop.js: the Stop engine over stop rows. The generic rows only pass or warn; a block comes only from a
// repo's own rows, made up here.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkStop, checkText } = require('../lib/stop.js');
const generic = require('../packs/generic.js');
const { loadConfig } = require('../lib/config.js');
const { repo } = require('./support.js');

const GENERIC = { stopRows: generic.stopRows };
const say = (text) => ( { readLast: () => text } );

// [ name, expected rule, message ]
const WARNED = [
  [ 'a recommendation, then a question', 'recommend', 'The review is closed. Yes or no on the three rules? I recommend yes to all 3.' ],
  [ 'which way to run it', 'recommend', '## TL;DR\n- The plan has 4 tasks.\n- Which way to run it? (I recommend one agent per task).' ],
  [ 'options with a (Recommended) mark', 'recommend', 'Which one do you want?\n- A. Wait.\n- B. Ship the 2 colour fixes now. (Recommended)\n- C. Leave it.' ],
  [ 'my pick, then a question', 'recommend', 'Which should come next? 1. A recipe page (my pick). 2. A sample screen. 3. A command.' ],
  [ 'say go to start', 'say-go', '## What I need from you\nShall I start the next step? Say **go** and I begin.' ],
  [ 'want me to', 'say-go', 'The 4 follow-ups are small and block nothing.\nWant me to file them as issues?' ]
];

const PASSED = [
  [ 'a Gate: line', 'gate:gate-line', 'Tests are green.\nGate: the release name is yours to pick.\nMay I merge into local main?' ],
  [ 'a done report with no question', 'no-question', '- The scores are on local main.\n- Next by default: file the 3 follow-ups.\nAbout 85% done.' ],
  [ 'spec approval, even with a pick', 'gate:spec-or-plan', '## TL;DR\n- Spec is ready. Nothing is built until you approve.\n- (a) Keep the confirm. My pick.\n- I need: "approved", plus (a) or (b)?' ],
  [ 'a force push', 'gate:destructive', 'The branch has to replace the old commit, so it needs a force push.\n**Say "push" and I\'ll force-push.**' ],
  [ 'something paid', 'gate:paid', 'The hosted runner costs money per minute. Shall I turn it on?' ],
  [ 'a reply to post', 'gate:outward', 'Reply I would post: "Fixed: merged in." **Say "post" and I will post it.** Shall I go ahead?' ],
  [ 'a real question with no default', 'no-rule', 'I found two ways to name the screen and both read fine. Which name do you prefer, Board or Desk?' ],
  [ 'a question with no default', 'gate:no-default', 'Should the header say Team or Group? There is no good default here: both are used. Which one?' ]
];

test('the generic rows warn on a needless ask and never block', () => {
  for ( const [ name, rule, text ] of WARNED ) assert.deepStrictEqual(checkText(text, GENERIC.stopRows), { result: 'warn', rule }, name);
});

test('real gates, no question and open questions pass', () => {
  for ( const [ name, rule, text ] of PASSED ) assert.deepStrictEqual(checkText(text, GENERIC.stopRows), { result: 'pass', rule }, name);
});

test('a question mark inside code or a link is not a question; an empty message passes', () => {
  assert.strictEqual(checkText('I recommend `a?b` and https://x.y/?q=1 for more. Done.', GENERIC.stopRows).result, 'pass');
  assert.deepStrictEqual(checkText('', GENERIC.stopRows), { result: 'pass', rule: 'no-message' });
});

test('with the generic pack only (no config), "want me to" warns and a merge ask never blocks', (t) => {
  const config = loadConfig(repo(t).dir);
  assert.deepStrictEqual(checkStop({ transcript_path: 'x' }, config, say('Done.\nWant me to start the next part?')), { result: 'warn', rule: 'say-go' });
  assert.notStrictEqual(checkStop({ transcript_path: 'x' }, config, say('Tests are green. May I merge into local main?')).result, 'block');
});

test('stop_hook_active passes, whatever the message says', () => {
  assert.deepStrictEqual(checkStop({ stop_hook_active: true }, GENERIC, say('I recommend B. Shall I start?')), { result: 'pass', rule: 'stop_hook_active' });
});

// A repo's own rows, as a repo pack would add them.
const MERGE = { id: 'merge-ask', kind: 'ask', level: 'block', reason: 'Merging is already allowed. Merge it and report it.',
  re: /\b(may|can|should) (I|we) merge\b/i, also: /\b(green|reviewed)\b/i };
const PUSH = { id: 'push-ask', kind: 'ask', level: 'block', reason: 'Pushing is already allowed.',
  re: /\b(may|can) I push\b/i, unless: /\bupstream\b/i, after: (input, facts) => facts.ahead() || 'nothing-to-push' };
const NOTE = { id: 'odd-command', kind: 'note', level: 'warn', check: (text) => /```[\s\S]*make all[\s\S]*```/.test(text) ? 'make all' : '' };
const REPO = { stopRows: [ ...generic.stopRows, MERGE, PUSH, NOTE ] };

test('a repo row blocks with its reason; also and unless narrow it', () => {
  const r = checkStop({}, REPO, { ...say('Tests are green. May I merge into local main?'), ahead: () => true });
  assert.deepStrictEqual(r, { result: 'block', rule: 'merge-ask', reason: MERGE.reason });
  assert.strictEqual(checkStop({}, REPO, { ...say('May I merge into local main?'), ahead: () => true }).rule, 'no-rule');
  assert.strictEqual(checkStop({}, REPO, { ...say('May I push it upstream?'), ahead: () => true }).rule, 'no-rule');
});

test('after turns a match into a pass with its own rule name', () => {
  assert.deepStrictEqual(checkStop({}, REPO, { ...say('All merged. May I push?'), ahead: () => false }), { result: 'pass', rule: 'nothing-to-push' });
  assert.strictEqual(checkStop({}, REPO, { ...say('All merged. May I push?'), ahead: () => true }).result, 'block');
});

test('a block row of a repo pack wins over a generic warn row in the same message (order)', () => {
  const r = checkStop({}, REPO, { ...say('Tests are green. Should I merge into local main? Want me to?'), ahead: () => true });
  assert.strictEqual(r.rule, 'merge-ask');
  // the generic recommend row still comes first, as before
  assert.strictEqual(checkText('I recommend yes. May I push?', REPO.stopRows).rule, 'recommend');
});

test('a note row warns with its detail only when nothing else fired, and never hides a block', () => {
  const block = '```\nmake all\n```\n';
  assert.deepStrictEqual(checkStop({}, REPO, { ...say('Run this:\n' + block + 'Done.'), ahead: () => true }), { result: 'warn', rule: 'odd-command', detail: 'make all' });
  assert.strictEqual(checkStop({}, REPO, { ...say(block + 'Tests are green. May I merge?'), ahead: () => true }).result, 'block');
});

test('the last assistant text is read from a transcript', (t) => {
  const fs = require('node:fs'), path = require('node:path');
  const r = repo(t);
  const file = path.join(r.dir, 't.jsonl');
  fs.writeFileSync(file, [
    JSON.stringify({ type: 'assistant', message: { content: [ { type: 'text', text: 'Old. Want me to go?' } ] } }),
    JSON.stringify({ type: 'user', message: { content: 'go' } }),
    JSON.stringify({ type: 'assistant', message: { content: [ { type: 'text', text: 'Done. Nothing to ask.' }, { type: 'tool_use' } ] } })
  ].join('\n') + '\n');
  assert.deepStrictEqual(checkStop({ transcript_path: file }, GENERIC), { result: 'pass', rule: 'no-question' });
});
