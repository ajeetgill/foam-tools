// The foam3 pack: traps of foam3 that a pattern can see in the lines a commit adds, checks over whole files, the
// commit checks that build the classes, and hints before a lookup, a build or an edit. Rows read only the app's
// source folders (config.roots, default src) and never the foam3 folder. See lib/repo.js for the config keys.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const repo = require('../lib/repo.js');
const { cspecRows } = require('../lib/cspec.js');
const { cssAuditRow } = require('../lib/cssAudit.js');
const testGate = require('../lib/testGate.js');
const classLint = require('../lib/classLint.js');
const lookup = require('../lib/lookup.js');

const { isTest } = repo;
// In the app's source and not foam3's: every row starts here.
const own = (f, ctx) => ! repo.underFoam3(f, ctx.options) && ! /(^|\/)node_modules\//.test(f);
const srcFile = (f, ctx) => own(f, ctx) && repo.inRoots(f, repo.sourceRoots(ctx.config));
const srcJs = (f, ctx) => /\.js$/.test(f) && srcFile(f, ctx);
const viewJs = (f, ctx) => srcJs(f, ctx) && ! isTest(f);
const javaOrJs = (f, ctx) => /\.(?:java|js)$/.test(f) && srcFile(f, ctx);   // javaCode lives in .js models
const testFile = (f, ctx) => isTest(f) && srcFile(f, ctx);
const anyOwn = (re) => (f, ctx) => re.test(f) && own(f, ctx);

const lineRows = [
  { id: 'always-true', files: testFile, moved: true,
    re: /\btest\(\s*true\s*,/,
    why: 'test(true, ...) passes whatever the code does; assert the condition' },
  // foam3 keeps a hidden "Confirm" element inside a button that asks to confirm (confirmationRequired)
  { id: 'hidden-text', files: (f, ctx) => /Test\.js$/.test(f) && srcFile(f, ctx), moved: true,
    re: /\.textContent\b/,
    when: (text) => /button|\[data-action|ActionView/i.test(text),
    why: 'textContent of a button holds hidden text: foam3 keeps a hidden "Confirm" in a button that asks to confirm. Read the words a person sees (the label element, or innerText), and find a button by its action name (data-action)' },
  { id: 'browser-dialog', files: viewJs, warn: true,
    re: /\bwindow\.(?:confirm|alert|prompt)\s*\(|(?<![.\w])(?:confirm|alert|prompt)\s*\(/,
    skip: /ConfirmationModal|function\s+(?:confirm|alert|prompt)\b/,
    why: 'use foam.u2.dialog.ConfirmationModal, never window.confirm/alert/prompt' },
  { id: 'clickable-span', files: srcJs, moved: true,
    re: /start\(\s*['"](?:span|div|li|td|img)['"][^)]*\)[^;]*\.on\(\s*['"](?:click|dblclick|mousedown|pointerdown)['"]/,
    why: 'a clickable span/div; make it a FOAM action or a u2 component' },
  { id: 'find-predicate', files: javaOrJs,
    re: /\bfind_\(\s*\w+\s*,\s*(?:foam\.mlang\.)?(?:MLang\.)?(?:AND|OR|EQ|NEQ|IN|CONTAINS|INSTANCE_OF)\s*\(/,
    why: "foam3's Java find_ casts its argument to an id; use select with a predicate (limit 1)" },
  { id: 'element-method-name', files: srcJs,
    re: /^\s*(?:async\s+)?function\s+(?:load|write)\s*\(/,
    why: 'a u2 view method named load()/write() replaces the one that draws the view' },
  { id: 'container-type', files: viewJs,
    re: /container-type\s*:/,
    why: "container-type gives an element no intrinsic width: fields collapse to 0 inside foam3's shrink-to-fit section grids" },
  { id: 'media-rem', files: viewJs,
    re: /@media[^{]*\d(?:\.\d+)?rem\b/,
    why: "rem in a media query is the browser's 16px, not foam3's 10px root: use px" },
  { id: 'sticky-attr', files: srcJs,
    re: /\bselect\[data-/,
    why: 'ChoiceView wraps its <select>: query [data-x] select' },
  { id: 'delete-permission', files: anyOwn(/\.(?:jrl|js|java)$/),
    re: /["'][a-z]\w*\.delete\./,
    why: "foam3's AuthorizationDAO checks <model>.remove.<id>, never .delete.: a .delete. permission grants nothing. Use .remove." },
  { id: 'comics-v2-screen', files: anyOwn(/\.(?:js|jrl)$/),
    re: /foam\.comics\.v2\.(?:DAOBrowseControllerView|DAOSummaryView|DAOUpdateView|DAOCreateView)\b/,
    why: "foam3's old v2 list and summary screens draw their own header and a card border under the stack's. A list screen is a DAOMenu2 menu (the v3 DAOController); from code, push config.browseController" },
  { id: 'dropped-adduser', files: javaOrJs,
    re: /\.addUser\(/,
    when: (text, m) => droppedCall(text, m.index),
    why: 'Subject.addUser returns a new subject and changes nothing itself; use the result (Subject s2 = s.addUser(u))' },
  { id: 'then-no-catch', files: viewJs, warn: true,
    re: /\.load\(\)\.then\(|DAO\.(?:find|select)\([^;]*\)\.then\(/,
    skip: /\.catch\(/,
    why: 'a load with no failure path: show the reason, never a blank screen' },
  // forms that foam3's own code marks as old; each still works, and a builder copies what it sees most
  { id: 'merge-delay', files: srcJs,
    re: /\bmergeDelay\s*:/,
    why: "mergeDelay is the old name of a listener's delay (foam3 src/foam/lang/Listener.js says legacy support): write delay:" },
  // menus.jrl only: on a CSpec (services.jrl) the key authenticate is current
  { id: 'menu-authenticate', files: anyOwn(/(^|\/)menus\.jrl$/),
    re: /(?:^|[^A-Za-z])authenticate"?\s*:/,
    why: 'the menu key authenticate is legacy (foam3 src/foam/core/menu/Menu.js): a menu needs sign-in by default, so write no key; a menu open to everyone says "authorizationStatus":"PUBLIC" (sign-in and sign-up screens: "UNAUTHENTICATED")' },
  { id: 'stack-block', files: srcJs,
    re: /foam\.u2\.stack\.StackBlock\b|\bStackBlock\.create\b/,
    why: "the app's stack is foam3's navigation Stack, which takes the view and logs a warning for a StackBlock: write stack.push(view, parent)" },
  { id: 'onload-sub', files: srcJs,
    re: /\bonload\.sub\b/,
    why: 'onload.sub is a 16 ms timer that logs a warning (foam3 src/foam/u2/Element2.js): the element exists in render(), so run the code there; where it must be in the page first, a merged listener says the wait' },
  { id: 'el-promise', files: srcJs,
    re: /\.el\(\)/,
    why: 'el() is the old U2 form and answers a Promise (foam3 src/foam/u2/Element2.js): el_() answers the element now' },
  { id: 'escaped-client', files: anyOwn(/(^|\/)services\.jrl$/),
    re: /"client"\s*:\s*"[^"]*\\"/,
    why: 'a client spec written as an escaped string: write it in triple quotes with no backslashes, "client": """{"of":"..."}"""' },
  // grows: a file may keep or lower its count; only one more line blocks
  { id: 'ctrl-reach', files: viewJs, grows: true,
    re: /\bthis\.ctrl\./,
    why: 'one more line that reaches through this.ctrl, which foam3 keeps for debugging only. Import what you call (notify, pushMenu, routeTo, stack) and call it as this.notify(...)' }
];

// True when the call at `at` is the whole statement: balanced receiver, no assignment or return before it, `);` after it.
function droppedCall(text, at) {
  const before = text.slice(0, at).trim(), t = text.trim();
  if ( /^(?:\/\/|\*|\/\*)/.test(t) || ! /\)\s*;\s*(?:\/\/.*)?$/.test(t) ) return false;
  if ( /^(?:return|throw|yield)\b/.test(before) || /[^=!<>]=[^=]/.test(before) ) return false;
  let depth = 0;
  for ( const c of before ) { if ( c === '(' ) depth++; else if ( c === ')' ) depth--; if ( depth < 0 ) return false; }
  if ( depth !== 0 ) return false;
  let d = 0;
  const rest = text.slice(at + '.addUser'.length);
  for ( let i = 0 ; i < rest.length ; i++ ) {
    if ( rest[i] === '(' ) d++;
    else if ( rest[i] === ')' && --d === 0 ) return /^\s*;\s*(?:\/\/.*)?$/.test(rest.slice(i + 1));
  }
  return false;
}

// A clickable span/div often spans lines: start('div') ... .on('click', ...) before the element ends.
// Reported under the clickable-span id; a moved pair is not new, and a lint-ok on either line clears it.
function clickAcrossLines(f, text, ctx) {
  const added = ctx.added.filter((a) => a.file === f);
  const out = [];
  for ( let i = 0 ; i < added.length ; i++ ) {
    const a = added[i];
    if ( ! /start\(\s*['"](?:span|div|li|td|img)['"]/.test(a.text) || /\.on\(\s*['"](?:click|dblclick)['"]/.test(a.text) ) continue;
    for ( let k = i + 1 ; k < Math.min(added.length, i + 6) ; k++ ) {
      const b = added[k];
      if ( b.line !== added[k - 1].line + 1 ) break;
      const click = /\.on\(\s*['"](?:click|dblclick)['"]/.test(b.text);
      if ( ! click && /\.end\(|\bstart\(/.test(b.text) ) break;
      if ( click ) {
        if ( ! ( a.moved && b.moved ) && ! /lint-ok:\s*clickable-span[ \t]+\S/.test(a.text + b.text) )
          out.push({ line: a.line, id: 'clickable-span', text: a.text.trim().slice(0, 100) + ' ... ' + b.text.trim().slice(0, 60) });
        break;
      }
    }
  }
  return out.length ? out : false;
}

// Models a CSpec serves (named in any services.jrl of the app), and the source of every DAO decorator.
const served = (ctx) => ctx.memo('served', () => new Set(ctx.list().filter((f) => /services\.jrl$/.test(f) && own(f, ctx))
  .flatMap((f) => [ ...( ctx.read(f) || '' ).matchAll(/\b([a-z]\w*(?:\.[a-z]\w*)+\.[A-Z]\w+)\b/g) ].map((m) => m[1]))));
const decoratorText = (ctx) => ctx.memo('decorators', () => ctx.list().filter((f) => /DAO\.(js|java)$/.test(f) && srcFile(f, ctx) && ! isTest(f)).map(ctx.read).filter(Boolean));
const foam3 = (ctx) => ctx.memo('foam3', () => repo.foam3Dir(ctx.root, ctx.options));
const foam3CSpecs = (ctx) => ctx.memo('cspecs', () => foam3(ctx) ? new Set(repo.walk(path.join(foam3(ctx), 'src')).filter((p) => /services\.jrl$/.test(p))
  .flatMap((p) => cspecRows(fs.readFileSync(p, 'utf8')).map((r) => r.name))) : new Set());
const foam3Class = (ctx, id) => foam3(ctx) && repo.read(path.join(foam3(ctx), 'src', id.replace(/\./g, '/') + '.js'));

const fileRows = [
  { id: 'clickable-span-lines', why: 'a clickable span/div; make it a FOAM action or a u2 component', check: (f, text, ctx) => srcJs(f, ctx) && clickAcrossLines(f, text, ctx) },
  { id: 'reset-no-purge', warn: true, why: 'sends RESET_CMD but never PURGE_CMD: listeners read the CSpec client cache again, which still holds the old rows. Send PURGE_CMD first',
    check: (f, text, ctx) => viewJs(f, ctx) && /\.cmd\([^)]*RESET_CMD/.test(text) && ! /PURGE_CMD/.test(text) },
  { id: 'unchecked-reference', warn: true, why: 'a Reference on a served model that no DAO decorator reads: can a client set it to a row it may not use? Check it in a decorator, or mark the property `// trusted: <why>`',
    check(f, text, ctx) {
      if ( ! viewJs(f, ctx) || ! /foam\.CLASS\(/.test(text) ) return false;
      const pkg = /package:\s*['"]([\w.]+)['"]/.exec(text), name = /\bname:\s*['"](\w+)['"]/.exec(text);
      if ( ! pkg || ! name || ! served(ctx).has(pkg[1] + '.' + name[1]) ) return false;
      // inside one property's { }: a [^}] span would run from the class's own name: into its first property
      const refs = [ ...text.matchAll(/class:\s*['"]Reference['"][^{}]*?name:\s*['"](\w+)['"]|name:\s*['"](\w+)['"][^{}]*?class:\s*['"]Reference['"]/g) ].map((m) => m[1] || m[2]);
      return refs.some((p) => {
        const at = text.indexOf("'" + p + "'");
        if ( /trusted:/.test(text.slice(Math.max(0, at - 300), at + 300)) ) return false;
        const cap = p[0].toUpperCase() + p.slice(1), upper = p.replace(/([A-Z])/g, '_$1').toUpperCase();
        return ! decoratorText(ctx).some((d) => d.includes('get' + cap + '(') || d.includes('.' + upper));
      });
    } },
  { id: 'doors', why: 'a DAO decorator overrides remove_ but not removeAll_: ProxyDAO forwards removeAll_ past it. Override it or say why in a `// doors:` comment',
    check(f, text, ctx) {
      if ( ! javaOrJs(f, ctx) || isTest(f) ) return false;
      if ( ! /extends\s+(?:foam\.dao\.)?\w*ProxyDAO\b|extends:\s*['"][\w.]*ProxyDAO['"]/.test(text) ) return false;
      // removeAll_ skips remove_ only: a decorator that guards put_ alone is not bypassed by it
      const overrides = /\bremove_\s*\(\s*(?:foam\.core\.)?X\b|\bremove_\s*\(\s*X\s+x|name:\s*['"]remove_['"]|function\s+remove_\s*\(/.test(text);
      return overrides && ! /removeAll_/.test(text) && ! /doors:/.test(text);
    } },
  { id: 'refine-replaces', warn: true, why: "a refinement adds a method foam3's class already has: SUPER goes to the parent class, so foam3's own body is lost and its later fixes never arrive. Mark a deliberate copy `COPIED FROM FOAM3 <file:lines>`",
    check(f, text, ctx) {
      if ( ! viewJs(f, ctx) ) return false;
      const addedHere = ctx.addedIn(f);
      return text.split(/foam\.CLASS\(/).slice(1).some((block) => {
        const target = /refines:\s*['"]([\w.]+)['"]/.exec(block);
        if ( ! target || /COPIED FROM FOAM3|lint-ok:\s*refine-replaces/.test(block) ) return false;
        const original = foam3Class(ctx, target[1]);
        return !! original && [ ...block.matchAll(/^\s*(?:async\s+)?function\s+(\w+)\s*\(/gm) ].some((m) =>
          addedHere.some((l) => l.includes('function ' + m[1])) && new RegExp('^\\s*(?:async\\s+)?function\\s+' + m[1] + '\\s*\\(', 'm').test(original));
      });
    } },
  { id: 'cspec-copy', why: 'a CSpec row that rebuilds a foam3 service (sets serviceScript or client) under the name foam3 already uses: foam3 merges a row into the stored one of the same id, so write only the fields that change; mark a kept copy `// copy-of foam3 <path> test <Test>` above it, with a *Test.js in the app that compares the two rows; and a partial row that must still set serviceScript or client on purpose gets `// lint-ok: cspec-copy <why>` above it',
    check(f, text, ctx) {
      if ( ! /\.jrl$/.test(f) || ! own(f, ctx) ) return false;
      const bad = cspecRows(text).filter((row) => {
        // a row that sets only boxClass (or serviceClass) is a partial: the merge keeps foam3's script and client
        if ( ! foam3CSpecs(ctx).has(row.name) || ! /"(?:serviceScript|client)"\s*:/.test(row.bare) ) return false;
        if ( /lint-ok:\s*cspec-copy/.test(row.comments) ) return false;
        const m = /copy-of foam3 (\S+) test (\w+Test)\b/.exec(row.comments);
        return ! ( m && ctx.list().some((p) => srcFile(p, ctx) && p.endsWith('/' + m[2] + '.js')) && fs.existsSync(path.join(ctx.root, m[1])) );
      });
      return bad.length ? 'rows: ' + bad.map((r) => r.name).join(', ') : false;
    } },
  { id: 'test-registered', why: 'a test class is missing from its folder\'s tests.jrl or pom.js; the test runner prints "Test not run" and exits 0',
    check(f, text, ctx) {
      const m = /^(.*\/test)\/(\w+Test)\.js$/.exec(f);
      if ( ! m || ! srcFile(f, ctx) || ! /foam\.CLASS\(/.test(text) || ! /extends:\s*['"]foam\.core\.test\.Test['"]/.test(text) ) return false;
      const word = new RegExp('\\b' + m[2] + '\\b');
      return ! word.test(ctx.read(m[1] + '/tests.jrl') || '') || ! word.test(ctx.read(m[1] + '/pom.js') || '');
    } },
  cssAuditRow({ files: viewJs })
];

// Checks the git hook runs on the whole commit.
const staged = (root) => execFileSync('git', [ 'diff', '--cached', '--name-only' ], { cwd: root, encoding: 'utf8' });
const commitChecks = [
  // the class lint builds the app's classes: only when the commit holds code or a journal
  { id: 'class-lint', run: ({ root, config }) => /\.(js|jrl|java)$/m.test(staged(root)) ? classLint.check(root, config) : { ok: true, text: '' } },
  { id: 'test-registry',
    run({ root, config }) {
      const found = testGate.registry(root, config).findings;
      return { ok: ! found.length, text: found.join('\n') };
    } }
];

// Advice before a tool runs. Each returns '' or the text to add.
const hints = [
  { id: 'foam3-class', tool: 'Bash|Grep|Glob', hook: 'before-lookup', check: (input, ctx) => lookup.classAnswer(input, ctx.root, ctx.options) },
  { id: 'foam3-skill', tool: 'Edit|Write', hook: 'before-edit-skill', check: (input) => lookup.skillHint(input) },
  { id: 'class-lint', tool: 'Bash', hook: 'before-build', check: (input, ctx) => classLint.beforeBuild(input, ctx.root, ctx.config) }
];

// Only in a foam3 app: a repo with the foam3 folder (options.foam3Dir, default foam3) and its src/.
const appliesTo = (root, options) => !! repo.foam3Dir(root, options);

module.exports = { name: 'foam3', appliesTo, lineRows, fileRows, commitChecks, hints };
