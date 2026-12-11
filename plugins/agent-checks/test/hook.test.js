// scripts/hook.js, as Claude Code runs it: SessionStart writes the plugin folder and the one-time note, PreToolUse
// gives the hint rows' advice, Stop checks the last message and logs every check.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { repo, PLUGIN } = require('./support.js');

const hook = (r, event, input, env = {}) => {
  const x = r.script('scripts/hook.js', [ event ], { input: JSON.stringify({ cwd: r.dir, session_id: 's1', ...input }), env: { CLAUDE_PLUGIN_ROOT: PLUGIN, ...env } });
  assert.strictEqual(x.code, 0, x.err);
  return x.out ? JSON.parse(x.out) : null;
};
const events = (r, name) => {
  const f = path.join(r.dir, '.git/harness/events.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map(JSON.parse).filter((e) => ! name || e.hook === name) : [];
};

test('SessionStart writes the plugin folder for the git hooks and other plugins, and says the note once', (t) => {
  const r = repo(t);
  const first = hook(r, 'SessionStart', { hook_event_name: 'SessionStart' });
  assert.strictEqual(fs.readFileSync(path.join(r.dir, '.git/agent-checks/plugin-root'), 'utf8').trim(), PLUGIN);
  assert.strictEqual(fs.readFileSync(path.join(r.dir, '.git/agent-checks/roots/agent-checks'), 'utf8').trim(), PLUGIN);
  assert.match(first.systemMessage, /checks\.config\.js/);
  assert.match(first.systemMessage, /install-git-hooks/);
  assert.strictEqual(hook(r, 'SessionStart', {}), null, 'the note shows once');
});

test('SessionStart with a broken config says so and does not fail', (t) => {
  const r = repo(t);
  r.put({ '.claude/checks.config.js': "module.exports = { packs: [ './nope.js' ] };\n" });
  assert.match(hook(r, 'SessionStart', {}).systemMessage, /nope\.js/);
});

test('SessionStart before another plugin has written its folder says nothing false: that plugin\'s session start may run next', (t) => {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const r = repo(t);
  r.put({ '.claude/checks.config.js': "module.exports = { packs: [ 'agent-checks/generic', 'other-checks/rules' ] };\n" });
  // an installed copy: no other plugin beside it
  const installed = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'installed-agent-checks-')));
  t.after(() => fs.rmSync(installed, { recursive: true, force: true }));
  fs.cpSync(PLUGIN, installed, { recursive: true });
  const x = spawnSync('node', [ path.join(installed, 'scripts', 'hook.js'), 'SessionStart' ], { cwd: r.dir, input: JSON.stringify({ cwd: r.dir }), encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: installed } });
  assert.strictEqual(x.status, 0, x.stderr);
  assert.strictEqual(x.stdout, '');
  // the commit gate still says it, when the plugin is truly missing
  assert.throws(() => require(path.join(installed, 'lib', 'config.js')).loadConfig(r.dir), /other-checks was not found/);
});

test('outside a git repo every event is quiet', (t) => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-git-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for ( const e of [ 'SessionStart', 'PreToolUse', 'Stop' ] ) {
    const x = require('node:child_process').spawnSync('node', [ path.join(PLUGIN, 'scripts/hook.js'), e ], { cwd: dir, input: JSON.stringify({ cwd: dir }), encoding: 'utf8' });
    assert.strictEqual(x.status, 0, e);
    assert.strictEqual(x.stdout, '', e);
  }
});

const bash = (r, command, extra = {}) => hook(r, 'PreToolUse', { tool_name: 'Bash', tool_input: { command, ...extra } });
const advice = (out) => out ? out.hookSpecificOutput.additionalContext : '';

test('an unquoted glob after --include or --exclude gets the quoted form, every time', (t) => {
  const r = repo(t);
  assert.ok(advice(bash(r, 'grep -rn foo --include=*.js src')).includes("--include='*.js'"));
  assert.ok(advice(bash(r, 'cd src && grep -rln foo --include=*.js --include=*.mjs .')).includes("--include='*.mjs'"));
  assert.ok(advice(bash(r, 'grep -rn foo --exclude=*.min.js --exclude-dir=node_modules* .')).includes("--exclude='*.min.js'"));
  assert.match(advice(bash(r, 'git ls-files | xargs grep -n foo --include=*.js')), /no matches found/);
  assert.strictEqual(events(r, 'before-lookup').length, 4);
  for ( const c of [ "grep -rn foo --include='*.js' src", 'grep -rn foo --include="*.js" src', 'grep -rn foo --include=\\*.js src',
    'grep -rn foo --include-dir=src', 'grep -rn foo --exclude-dir=node_modules src', 'ls *.js', 'echo --include=*.js' ] )
    assert.strictEqual(advice(bash(r, c)), '', c);
});

test('a long command named in the config gets the background advice unless it already runs in the background', (t) => {
  const r = repo(t);
  r.put({ '.claude/checks.config.js': "module.exports = { options: { longCommands: [ /(^|[;&|(]\\s*)npm (run )?test\\b/ ] } };\n" });
  assert.match(advice(bash(r, 'npm test')), /run_in_background/);
  assert.match(advice(bash(r, 'cd x && npm run test 2>&1 | tail -5')), /run_in_background/);
  assert.strictEqual(advice(bash(r, 'npm test', { run_in_background: true })), '');
  assert.strictEqual(advice(bash(r, 'npm test &')), '');
  assert.strictEqual(advice(bash(r, 'cat package.json')), '');
  assert.strictEqual(events(r, 'before-build').filter((e) => e.detail === 'background').length, 2);
});

test('with no long commands named, no background advice', (t) => {
  assert.strictEqual(advice(bash(repo(t), 'npm test')), '');
});

test('the Stop hook blocks with a plain reason, passes, warns without blocking, and logs every check', (t) => {
  const r = repo(t);
  r.put({ '.claude/checks.config.js': `module.exports = { packs: [ 'agent-checks/generic', { name: 'ours', stopRows: [
    { id: 'merge-ask', kind: 'ask', level: 'block', re: /may I merge/i, also: /green/, reason: 'Merging a green branch is already allowed: merge it.' } ] } ] };\n` });
  const transcript = path.join(r.dir, 't.jsonl');
  const say = (text) => fs.writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { content: [ { type: 'text', text } ] } }) + '\n');
  const stop = (extra = {}) => hook(r, 'Stop', { transcript_path: transcript, ...extra });
  say('Tests are green. May I merge into local main?');
  assert.deepStrictEqual(stop(), { decision: 'block', reason: 'Merging a green branch is already allowed: merge it.' });
  say('Tests are green.\nGate: the name is yours to pick.\nMay I merge?');
  assert.strictEqual(stop(), null);
  say('I recommend B. Which one?');
  assert.strictEqual(stop(), null, 'a recommend ask only warns');
  say('Tests are green. May I merge into local main?');
  assert.strictEqual(stop({ stop_hook_active: true }), null, 'the second stop is never blocked');
  assert.deepStrictEqual(events(r, 'before-stop').map((e) => [ e.result, e.detail, e.session ]), [
    [ 'block', 'stop: merge-ask', 's1' ], [ 'pass', 'stop: gate:gate-line', 's1' ], [ 'warn', 'stop: recommend', 's1' ], [ 'pass', 'stop: stop_hook_active', 's1' ] ]);
});

test('the Stop hook never blocks when the config is broken', (t) => {
  const r = repo(t);
  r.put({ '.claude/checks.config.js': 'throw new Error("x");\n' });
  assert.strictEqual(hook(r, 'Stop', { transcript_path: 'none' }), null);
});

test('the PreToolUse hook runs for Bash, Grep, Glob, Edit and Write, and an Edit hint row gets the edit', (t) => {
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
  const matcher = new RegExp('^(?:' + hooks.hooks.PreToolUse[0].matcher + ')$');
  for ( const tool of [ 'Bash', 'Grep', 'Glob', 'Edit', 'Write' ] ) assert.ok(matcher.test(tool), tool);
  assert.ok(! matcher.test('Read'));
  const r = repo(t);
  r.put({ '.claude/checks.config.js': "module.exports = { packs: [ { name: 'p', hints: [ { id: 'e', tool: 'Edit|Write', check: (i) => 'editing ' + i.tool_input.file_path } ] } ] };\n" });
  assert.strictEqual(advice(hook(r, 'PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'a.js' } })), 'editing a.js');
  assert.strictEqual(advice(hook(r, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })), '');
});
