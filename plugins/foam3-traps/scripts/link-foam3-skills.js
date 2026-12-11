#!/usr/bin/env node
// link-foam3-skills: links each skill folder that foam3 ships (<foam3>/.claude/skills/<name>) into the repo's
// .claude/skills/<name>, so Claude Code loads it here.
//   node scripts/link-foam3-skills.js           shows what it would link; changes nothing
//   node scripts/link-foam3-skills.js --write   makes the links
// A name that already exists in .claude/skills is left as it is. The links are relative, so they work in every
// clone that has foam3 at the same place.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const repo = require('../lib/repo.js');

function plan(root) {
  const foam3 = repo.foam3Dir(root, repo.configOf(root).options);
  const from = foam3 && path.join(foam3, '.claude', 'skills');
  if ( ! from || ! fs.existsSync(from) ) return { from: null, link: [], keep: [] };
  const to = path.join(root, '.claude', 'skills');
  const skills = fs.readdirSync(from, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(from, e.name, 'SKILL.md'))).map((e) => e.name).sort();
  const exists = (n) => { try { fs.lstatSync(path.join(to, n)); return true; } catch (x) { return false; } };
  return { from, to, link: skills.filter((n) => ! exists(n)), keep: skills.filter(exists) };
}

function main(argv) {
  let root;
  try { root = execFileSync('git', [ 'rev-parse', '--show-toplevel' ], { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }).trim(); }
  catch (x) { console.error('Not in a git repo.'); return 1; }
  const p = plan(root);
  if ( ! p.from ) { console.log('Found no foam3 skills: there is no .claude/skills folder in this repo\'s foam3.'); return 1; }
  console.log(`foam3 skills: ${path.relative(root, p.from) || p.from}`);
  p.link.forEach((n) => console.log(`  link  .claude/skills/${n} -> ${path.relative(p.to, path.join(p.from, n))}`));
  p.keep.forEach((n) => console.log(`  leave .claude/skills/${n} (already there)`));
  if ( ! argv.includes('--write') ) { console.log(p.link.length ? 'Nothing changed yet: run again with --write to link them.' : 'Nothing to link.'); return 0; }
  fs.mkdirSync(p.to, { recursive: true });
  p.link.forEach((n) => fs.symlinkSync(path.relative(p.to, path.join(p.from, n)), path.join(p.to, n)));
  console.log(`Linked ${p.link.length} skills.`);
  return 0;
}

module.exports = { plan };

if ( require.main === module ) process.exitCode = main(process.argv.slice(2));
