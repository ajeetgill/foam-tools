// The config: which rule packs a repo uses, and the values its rows read.
//
// <repo top>/.claude/checks.config.js (JavaScript, so a row can carry a function):
//   module.exports = {
//     packs: [ 'agent-checks/generic', 'foam3-traps/foam3', './tools/our-rules.js' ],
//       // default: the generic pack, then every pack of each other plugin that wrote its folder at session start
//     roots: [ 'src' ],          // the source folders the file rows and the word check read; default: the whole repo
//     words: [ { old, new, re, nounOnly?, unless? } ],   // one word per thing (lib/words.js)
//     options: { exclude: [ 'vendor' ], fileSize: { code: 800, test: 1500, skip: [ /^gen\// ] } }
//   };
//
// A pack is named by plugin and file ('agent-checks/generic' is packs/generic.js here), by a path from the repo top,
// or written inline as an object. A pack of another plugin is found through the folder that plugin writes at
// session start (<git common dir>/agent-checks/roots/<plugin>), or beside this plugin when both are checked out.
// A pack: { name, appliesTo, lineRows, fileRows, stopRows, hints, commitChecks, scoreSources, words }; every key is optional.
// appliesTo(root, options) -> boolean: false leaves the pack out in that repo (a foam3 pack in a repo with no foam3).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PLUGIN_ROOT = path.join(__dirname, '..');
const PLUGIN_NAME = 'agent-checks';
const CONFIG_FILE = path.join('.claude', 'checks.config.js');
const NOTE = 'agent-checks runs with defaults: its generic rules, and the rules of every other checks plugin installed. To choose rule packs and source folders, add ' +
  '.claude/checks.config.js. To check every commit, run /agent-checks:install-git-hooks.';

// Each kind of row has its own id space; a line row and a file row share one, as both are named by lint-ok.
const ROW_KINDS = { rule: [ 'lineRows', 'fileRows' ], stop: [ 'stopRows' ], hint: [ 'hints' ], commit: [ 'commitChecks' ], score: [ 'scoreSources' ] };

/** The git common dir of the repo at root (shared by every worktree), or null outside git. */
function commonDir(root) {
  try { return execFileSync('git', [ 'rev-parse', '--path-format=absolute', '--git-common-dir' ], { cwd: root, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
  catch (x) { return null; }
}

/** The config of the repo at root, with every pack loaded and its rows joined. Throws with a plain message. */
function loadConfig(root) {
  const file = path.join(root, CONFIG_FILE);
  const present = fs.existsSync(file);
  let raw = {};
  if ( present ) {
    try { delete require.cache[require.resolve(file)]; raw = require(file); }
    catch (x) { throw new Error(`${CONFIG_FILE} could not be loaded: ${x.message}`); }
  }
  const options = raw.options || {};
  const packs = ( raw.packs || defaultPacks(root) ).map((spec) => loadPack(spec, root))
    .filter((p) => typeof p.appliesTo !== 'function' || p.appliesTo(root, options));
  const config = {
    packs,
    roots: raw.roots || [],
    words: [ ...( raw.words || [] ), ...packs.flatMap((p) => p.words || []) ],
    options,
    note: present ? '' : NOTE,
    file: present ? file : null
  };
  checkNames(packs);
  for ( const keys of Object.values(ROW_KINDS) ) for ( const k of keys ) config[k] = packs.flatMap((p) => p[k] || []);
  return config;
}

// With no packs named, an installed plugin's rules are on: the generic pack, then every pack of each plugin that
// wrote its folder under roots/ (a folder that is gone is left out).
function defaultPacks(root) {
  const common = commonDir(root);
  const dir = common && path.join(common, 'agent-checks', 'roots');
  const others = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((p) => p !== PLUGIN_NAME).sort() : [];
  return [ PLUGIN_NAME + '/generic', ...others.flatMap((plugin) => {
    const packs = path.join(fs.readFileSync(path.join(dir, plugin), 'utf8').trim(), 'packs');
    return fs.existsSync(packs) ? fs.readdirSync(packs).filter((f) => f.endsWith('.js')).sort().map((f) => plugin + '/' + f.slice(0, -3)) : [];
  }) ];
}

function loadPack(spec, root) {
  if ( spec && typeof spec === 'object' ) return { name: spec.name || 'inline', ...spec };
  const file = packFile(spec, root);
  if ( ! fs.existsSync(file) ) throw new Error(`pack ${spec}: no file ${file}`);
  let pack;
  try { pack = require(file); } catch (x) { throw new Error(`pack ${spec} could not be loaded: ${x.message}`); }
  return { ...pack, name: pack.name || spec };
}

function packFile(spec, root) {
  if ( /^\.{0,2}\//.test(spec) ) return path.resolve(root, spec);
  const [ plugin, name ] = spec.split('/');
  if ( ! name ) throw new Error(`pack ${spec}: name a pack as <plugin>/<pack> or as a path starting with ./`);
  return path.join(pluginFolder(plugin, root), 'packs', name + '.js');
}

function pluginFolder(plugin, root) {
  if ( plugin === PLUGIN_NAME ) return PLUGIN_ROOT;
  const common = commonDir(root);
  const marker = common && path.join(common, 'agent-checks', 'roots', plugin);
  if ( marker && fs.existsSync(marker) ) {
    const dir = fs.readFileSync(marker, 'utf8').trim();
    if ( fs.existsSync(dir) ) return dir;
  }
  const sibling = path.join(PLUGIN_ROOT, '..', plugin);
  if ( fs.existsSync(sibling) ) return sibling;
  throw Object.assign(new Error(`pack ${plugin}/...: the plugin ${plugin} was not found. Install it, then start a Claude Code ` +
    `session in this repo once: its session start writes its folder to ${marker || '<git common dir>/agent-checks/roots/' + plugin}`), { code: 'PLUGIN_NOT_FOUND' });
}

// Two packs with one row id would let one rule hide the other: fail and name both.
function checkNames(packs) {
  const seenPack = new Set();
  for ( const p of packs ) {
    if ( seenPack.has(p.name) ) throw new Error(`pack ${p.name} is named twice in ${CONFIG_FILE}`);
    seenPack.add(p.name);
  }
  for ( const [ kind, keys ] of Object.entries(ROW_KINDS) ) {
    const owner = new Map();
    for ( const p of packs ) for ( const k of keys ) for ( const row of p[k] || [] ) {
      if ( owner.has(row.id) && owner.get(row.id) !== p.name ) throw new Error(`${kind} id "${row.id}" is in two packs: ${owner.get(row.id)} and ${p.name}`);
      if ( owner.has(row.id) ) throw new Error(`${kind} id "${row.id}" is twice in pack ${p.name}`);
      owner.set(row.id, p.name);
    }
  }
}

module.exports = { loadConfig, commonDir, PLUGIN_ROOT, NOTE };
