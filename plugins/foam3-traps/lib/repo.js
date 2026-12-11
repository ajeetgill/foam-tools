// What every foam3-traps part asks of a repo: where its foam3 is, which folders hold its own source, and where the
// agent-checks plugin is.
//
// Config keys (in .claude/checks.config.js, read through agent-checks):
//   roots                 the app's source folders; default [ 'src' ], the foam3 layout
//   options.foam3Dir      the foam3 folder, from the repo top; default 'foam3'
//   options.classPrefix   the class lint checks only classes whose id starts with it; default: every class whose
//                         file is outside the foam3 folder
//   options.testLists     list files of test names (one per line, # starts a comment); default: none
//   options.cssRules      the CSS audit's rule rows file; default: none (the audit is off)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const foam3Name = (options = {}) => ( options.foam3Dir || 'foam3' ).replace(/\/$/, '');

const sourceRoots = (config = {}) => config.roots && config.roots.length ? config.roots : [ 'src' ];

const inRoots = (f, roots) => roots.some((r) => f === r || f.startsWith(r.replace(/\/$/, '') + '/'));

const underFoam3 = (f, options) => inRoots(f, [ foam3Name(options) ]);

const isTest = (f) => /(^|\/)tests?\/|Test\.(js|java|ts)$|\.test\.m?[jt]s$/.test(f);

function commonDir(root) {
  try { return execFileSync('git', [ 'rev-parse', '--path-format=absolute', '--git-common-dir' ], { cwd: root, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
  catch (x) { return null; }
}

/**
 * The foam3 folder of the repo at root (absolute), or null. A worktree whose foam3 submodule is not checked out
 * uses the main checkout's.
 */
function foam3Dir(root, options) {
  const name = foam3Name(options);
  const here = path.join(root, name);
  if ( fs.existsSync(path.join(here, 'src')) ) return here;
  const common = commonDir(root);
  const main = common && path.join(path.dirname(common), name);
  return main && fs.existsSync(path.join(main, 'src')) ? main : null;
}

/** The agent-checks folder: the one its session start wrote, or the one beside this plugin. Null when neither. */
function agentChecksDir(root) {
  const common = root && commonDir(root);
  const marker = common && path.join(common, 'agent-checks', 'plugin-root');
  if ( marker && fs.existsSync(marker) ) {
    const dir = fs.readFileSync(marker, 'utf8').trim();
    if ( fs.existsSync(path.join(dir, 'lib', 'config.js')) ) return dir;
  }
  const sibling = path.join(__dirname, '..', '..', 'agent-checks');
  return fs.existsSync(path.join(sibling, 'lib', 'config.js')) ? sibling : null;
}

/** The repo's config through agent-checks, or the defaults when agent-checks or the config is not there. */
function configOf(root) {
  const dir = agentChecksDir(root);
  if ( dir ) {
    try { return require(path.join(dir, 'lib', 'config.js')).loadConfig(root); } catch (x) { /* a broken config: the defaults */ }
  }
  return { roots: [], options: {} };
}

/** Append one event to the repo's event log through agent-checks; nothing when it is not there. */
function logEvent(root, fields) {
  const dir = agentChecksDir(root);
  return dir ? require(path.join(dir, 'lib', 'events.js')).logEvent(root, fields) : false;
}

function walk(dir) {
  if ( ! fs.existsSync(dir) ) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? ( e.name === 'node_modules' ? [] : walk(p) ) : [ p ];
  });
}

function read(f) { try { return fs.readFileSync(f, 'utf8'); } catch (x) { return null; } }

module.exports = { foam3Name, foam3Dir, sourceRoots, inRoots, underFoam3, isTest, commonDir, agentChecksDir, configOf, logEvent, walk, read };
