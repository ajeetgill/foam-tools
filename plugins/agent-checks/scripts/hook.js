#!/usr/bin/env node
// hook: the one entry for every Claude Code hook event of this plugin. Reads the hook input on stdin.
//   node scripts/hook.js SessionStart   writes the plugin folder for the git hooks and other plugins; the one-time note
//   node scripts/hook.js PreToolUse     the hint rows of every pack: advice only, never blocks
//   node scripts/hook.js Stop           the Stop engine (lib/stop.js): logs every check; blocks only for a block row
// Outside a git repo, or when the config cannot be loaded, it never blocks.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadConfig, commonDir, PLUGIN_ROOT } = require('../lib/config.js');
const { checkStop } = require('../lib/stop.js');
const { logEvent } = require('../lib/events.js');

function topOf(cwd) {
  try { return execFileSync('git', [ 'rev-parse', '--show-toplevel' ], { cwd, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
  catch (x) { return null; }
}

function sessionStart(root, input) {
  const dir = path.join(commonDir(root), 'agent-checks');
  const plugin = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT;
  // the git hooks read plugin-root; another plugin's pack is found through roots/<name>. Rewritten each session,
  // so a plugin update moves them.
  fs.mkdirSync(path.join(dir, 'roots'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin-root'), plugin + '\n');
  fs.writeFileSync(path.join(dir, 'roots', 'agent-checks'), plugin + '\n');
  let note;
  try { note = loadConfig(root).note; }
  catch (x) {
    // another plugin's session start may not have run yet (hooks of one event run in no set order): the commit gate
    // still says so if that plugin is really missing
    if ( x.code === 'PLUGIN_NOT_FOUND' ) return null;
    return { systemMessage: 'agent-checks: ' + x.message };
  }
  const marker = path.join(dir, 'noted');
  if ( ! note || fs.existsSync(marker) ) return null;
  fs.writeFileSync(marker, new Date().toISOString() + '\n');
  return { systemMessage: note, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: note } };
}

function preToolUse(root, input, config) {
  const ctx = { root, config, options: config.options };
  const advice = [];
  for ( const h of config.hints ) {
    if ( h.tool && ! new RegExp('^(?:' + h.tool + ')$').test(input.tool_name || '') ) continue;
    const text = h.check(input, ctx);
    if ( ! text ) continue;
    advice.push(text);
    logEvent(root, { hook: h.hook || 'before-tool', result: 'advised', detail: h.id, session: input.session_id });
  }
  return advice.length ? { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: advice.join('\n\n') } } : null;
}

function stop(root, input, config) {
  const r = checkStop(input, config);
  logEvent(root, { hook: 'before-stop', result: r.result, detail: 'stop: ' + r.rule + ( r.detail ? ' ' + r.detail : '' ), session: input.session_id, rules: {} });
  return r.result === 'block' ? { decision: 'block', reason: r.reason } : null;
}

function run(event, input) {
  const root = topOf(input.cwd || process.cwd());
  if ( ! root ) return null;
  if ( event === 'SessionStart' ) return sessionStart(root, input);
  let config;
  try { config = loadConfig(root); } catch (x) { return null; }
  if ( event === 'PreToolUse' ) return preToolUse(root, input, config);
  if ( event === 'Stop' ) return stop(root, input, config);
  return null;
}

module.exports = { run };

if ( require.main === module ) {
  let raw = '';
  process.stdin.on('data', (d) => raw += d).on('end', () => {
    let input = {};
    try { input = JSON.parse(raw); } catch (x) { /* no input: nothing to check */ }
    let out = null;
    try { out = run(process.argv[2], input); } catch (x) { out = null; }   // a hook that breaks must not stop the session
    if ( out ) process.stdout.write(JSON.stringify(out) + '\n');
  });
}
