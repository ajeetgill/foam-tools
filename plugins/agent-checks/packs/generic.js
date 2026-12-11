// The generic pack: rules for any repo. Nothing here blocks until the git hooks are installed, and the Stop rows
// only let a message pass or warn (see lib/stop.js).
'use strict';
const { execFileSync } = require('node:child_process');
const { isTest, inLoop, lineCount } = require('../lib/rules.js');
const words = require('../lib/words.js');

const CODE = /\.(?:m?js|cjs|ts)$/;
const SKIP = [ /(^|\/)vendor\//, /(^|\/)node_modules\// ];

const inRoots = (f, roots) => ! roots.length || roots.some((r) => f === r || f.startsWith(r.replace(/\/$/, '') + '/'));

function fileSizeLimits(options) {
  const o = options.fileSize || {};
  return { code: o.code || 800, test: o.test || 1500, skip: o.skip || SKIP };
}

const TEST_CODE = (f) => isTest(f) && /\.(?:m?js|java|ts)$/.test(f);   // code files only: a recorded stream under test/ is data

const lineRows = [
  // wait(0) waits one redraw, not a fixed time; a one-digit timer is a tick
  { id: 'fixed-wait', moved: true,
    files: TEST_CODE,
    re: /(?<!Thread\.)\b(?:wait|sleep|delay)\(\s*[1-9]\d*\s*\)|setTimeout\([^;]*,\s*\d{2,}\s*\)/,
    when: (text, m, ctx, file, line) => ! inLoop(text, m.index, ctx.read(file), line),
    why: 'a test waits a fixed time; wait for what the screen or state shows, not a fixed time: poll for it up to a deadline, check that a state stays for a while when nothing must happen, or say why a gap is the check (`// lint-ok: fixed-wait <why>`)' },
  { id: 'fixed-wait-server', warn: true, moved: true,
    files: TEST_CODE,
    re: /\bThread\.sleep\(\s*[1-9]/,
    when: (text, m, ctx, file, line) => ! inLoop(text, m.index, ctx.read(file), line),
    why: 'a test sleeps a fixed time; poll the condition up to a deadline (a loop with a cap), or say why a gap is the check (`// lint-ok: fixed-wait-server <why>`)' }
];

const fileRows = [
  // A big file may shrink or stay, never grow: each added line makes it harder to read in one look.
  { id: 'file-size', why: 'a code file over its line limit grew, or was moved or renamed over it: split a part out into its own file, or put `// lint-ok: file-size <why>` in its first 5 lines',
    check(f, text, ctx) {
      const limits = fileSizeLimits(ctx.options);
      if ( ! CODE.test(f) || ! inRoots(f, ctx.config.roots) || limits.skip.some((re) => re.test(f)) ) return false;
      if ( /\/\/\s*lint-ok:\s*file-size[ \t]+\S/.test(text.split('\n').slice(0, 5).join('\n')) ) return false;
      const limit = isTest(f) ? limits.test : limits.code, size = lineCount(text), was = lineCount(ctx.before(f));
      return size > limit && size > was ? `${size} lines, was ${was}, limit ${limit}` : false;
    } }
];

// A final message that asks a person something. A gate is a real decision and passes; an ask with an obvious
// answer is only logged (a repo pack may add rows that block).
const stopRows = [
  { id: 'gate-line', kind: 'gate', re: /^\s*\**Gate:/im },   // a line starting `Gate:` marks a real gate the hook cannot see
  { id: 'spec-or-plan', kind: 'gate', re: /\b(approve|approval|approved|sign[- ]off)\b/i },
  { id: 'destructive', kind: 'gate', re: /\b(destructive|irreversible|force[- ]?push|drop (the )?(table|database)|delete (the )?(data|branch|database|repo))\b/i },
  { id: 'paid', kind: 'gate', re: /\b(paid|costs? money|billing|invoice|subscription)\b/i },
  { id: 'outward', kind: 'gate', re: /\bPR\s*#?\d+|\b(post|send) (the |a )?(reply|replies|comment|PR)\b|\bpost (it|them)\b/i },
  { id: 'no-default', kind: 'gate', re: /\bno (good |obvious |clear )?default\b|\bno way to (pick|choose)\b/i },
  { id: 'recommend', kind: 'ask', level: 'warn', order: 10,
    re: /\bI(?:'d| would)? recommend\b|\(recommended\)|\bmy (pick|recommendation)\b|\bI recommend\b/i,
    reason: 'You gave a recommendation and then asked. Take your recommendation, say in one line which and why, and go on.' },
  { id: 'say-go', kind: 'ask', level: 'warn', order: 90,
    re: /\bsay\W{0,3}(go|yes)\b|\bshall I (start|begin|go|proceed)\b|\b(want|would you like) me to\b|\bshould I (start|begin|go on|proceed)\b|\bonce you say\b/i,
    reason: 'Do not end with "say go" or "want me to". If the next step is clear, do it. Ask only at a real gate: something to approve, something destructive, paid or outward-facing, or a choice with no default.' }
];

// Advice before a Bash command. Each returns '' or the text to add to the agent's context.
const GLOB = /--(include|exclude)(-dir)?=[^\s'"\\]*[*?]/;
const hints = [
  // zsh stops on `grep --include=*.js` with "no matches found" before grep runs: advised every time, with the fixed form
  { id: 'glob', tool: 'Bash', hook: 'before-lookup',
    check(input) {
      const cmd = ( input.tool_input || {} ).command || '';
      if ( ! /(^|[^A-Za-z0-9_-])grep\s/.test(cmd) || ! GLOB.test(cmd) ) return '';
      const fixed = cmd.slice(0, 300).replace(/(--(?:include|exclude)(?:-dir)?=)([^\s'"\\]*[*?][^\s]*)/g, "$1'$2'");
      return 'zsh stops on an unquoted glob after --include= or --exclude= ("no matches found") before grep runs. Quote it: ' + fixed;
    } },
  // a command the config names as long (options.longCommands: RegExps) that is not already in the background
  { id: 'background', tool: 'Bash', hook: 'before-build',
    check(input, ctx) {
      const { command = '', run_in_background: background } = input.tool_input || {};
      const long = ( ctx.options.longCommands || [] ).some((re) => new RegExp(re).test(command));
      if ( ! long || background === true || /&\s*\)*\s*$/.test(command) ) return '';
      return 'This is a long run: start it with the Bash tool\'s run_in_background, then do other work or end your turn. ' +
        'You are re-invoked when it ends. Do not poll with sleep, and a foreground command stops at 600 s.';
    } }
];

// Checks the git hook runs on the whole commit. Each returns { ok, text }.
const commitChecks = [
  // one word per thing: only when the config names words, and the commit touches a file that can hold a label
  { id: 'old-word',
    run({ root, config }) {
      if ( ! config.words.length ) return { ok: true, text: '' };
      const staged = execFileSync('git', [ 'diff', '--cached', '--name-only' ], { cwd: root, encoding: 'utf8' });
      if ( ! /\.(js|jrl|java)$/m.test(staged) ) return { ok: true, text: '' };
      const found = words.scanTree(root, config.words, { roots: config.roots, skip: config.options.wordsSkip });
      return { ok: ! found.length, text: found.map(words.format).join('\n') };
    } }
];

module.exports = { name: 'generic', lineRows, fileRows, stopRows, hints, commitChecks };
