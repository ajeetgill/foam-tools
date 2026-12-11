// Two hints for an agent working in a foam3 app.
//   classAnswer  a search for a foam3 class by name (find -name X.js, grep -l "name: 'X'", the Glob or Grep tool) gets
//                the class's id and path at once, from a file lookup over foam3/src; the search still runs
//   skillHint    an edit of a test or a view names the skill foam3 ships for it (foam3/.claude/skills), once per
//                session per skill, and not when the session already loaded it
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const repo = require('./repo.js');

const CLASS = '[A-Z][A-Za-z0-9_]*';
const BY_NAME = new RegExp("name:\\s*\\\\?['\"](" + CLASS + ')');
const BY_ID = new RegExp('foam(?:\\\\?\\.[a-z][a-z0-9_]*)+\\\\?\\.(' + CLASS + ')');

// Is this a search whose target is foam3's source? Edits, builds, git and writes to a file are not lookups.
function searchesFoam3(tool, input, foam3) {
  const at = new RegExp('(^|[\\s/\'"])' + foam3 + '(/|\\s|$)');
  if ( tool === 'Bash' ) {
    const cmd = input.command || '';
    if ( ! /(^|[;&|(])\s*(cd [^;&|]*&&\s*)?(grep|rg|find|ls)\b/.test(cmd) || ! at.test(cmd) ) return false;
    return ! /sed -i|build\.sh|git |(^|[^0-9&])>[^&]/.test(cmd);   // 2>/dev/null is still a lookup; > file is not
  }
  return at.test(( input.path || '' ) + ' ' + ( input.pattern || '' ));
}

// The class name a lookup asks for, or ''.
function nameAsked(tool, input) {
  const named = (s) => ( BY_NAME.exec(s) || [] )[1] || ( BY_ID.exec(s) || [] )[1] || '';
  if ( tool === 'Glob' ) return ( new RegExp('(?:^|/)(' + CLASS + ')\\.(?:js|java|jrl)$').exec(input.pattern || '') || [] )[1] || '';
  if ( tool === 'Grep' ) return input.output_mode === 'content' ? '' : named(input.pattern || '');
  const cmd = input.command || '';
  const find = new RegExp('find[^|]*-name\\s+["\']?(' + CLASS + ')').exec(cmd);
  if ( find ) return find[1];
  return /grep[^|;]*\s-[a-zA-Z]*l/.test(cmd) ? named(cmd) : '';
}

// "<id> is at <path>" for up to 3 classes of that name: by file name, then by a name: line.
function whereIs(name, src, shown) {
  const files = repo.walk(src);
  let hits = files.filter((f) => path.basename(f) === name + '.js' || path.basename(f) === name + '.java').sort();
  if ( ! hits.length ) {
    const line = new RegExp("^\\s+name:\\s*['\"]" + name + "['\"]", 'm');
    hits = files.filter((f) => f.endsWith('.js') && line.test(repo.read(f) || '')).sort();
  }
  const out = hits.slice(0, 3).map((f) => {
    const text = repo.read(f) || '';
    const pkg = f.endsWith('.java') ? /^package\s+([\w.]+);/m.exec(text) : /package:\s*['"]([\w.]+)['"]/.exec(text);
    return `${pkg ? pkg[1] + '.' : ''}${name} is at ${shown}/${path.relative(src, f).split(path.sep).join('/')}`;
  });
  if ( hits.length > 3 ) out.push(`and ${hits.length - 3} more`);
  return out.join('; ');
}

function classAnswer(event, root, options) {
  const input = event.tool_input || {}, tool = event.tool_name;
  const name = repo.foam3Name(options);
  if ( ! searchesFoam3(tool, input, name) ) return '';
  const wanted = nameAsked(tool, input);
  const foam3 = wanted && repo.foam3Dir(root, options);
  const found = foam3 && whereIs(wanted, path.join(foam3, 'src'), name + '/src');
  return found ? found + '. (The search will still run.)' : '';
}

// The skills foam3 ships, by the kind of file an edit touches.
const SKILLS = [
  { skill: 'foam-test-builder', why: 'a test', test: (p) => /\/tests?\/|Test\.js$/.test(p) },
  { skill: 'foam-view-builder', why: 'a view or its CSS', test: (p) => /\/view\/|View\.js$|\.css$/.test(p) }
];

function skillHint(event) {
  const file = ( event.tool_input || {} ).file_path || '';
  if ( ! file || /\/foam3\/|\/docs\/|\/vendor\/|\.(md|json|html)$/.test(file) ) return '';
  const row = SKILLS.find((s) => s.test(file));
  if ( ! row ) return '';
  const transcript = event.transcript_path;
  if ( transcript && fs.existsSync(transcript) && new RegExp('"skill":"[^"]*' + row.skill + '"').test(fs.readFileSync(transcript, 'utf8')) ) return '';
  const marks = process.env.FOAM3_TRAPS_HINT_DIR || path.join(os.tmpdir(), 'foam3-traps-hints');
  const mark = path.join(marks, ( event.session_id || 'none' ) + '-' + row.skill);
  if ( fs.existsSync(mark) ) return '';
  fs.mkdirSync(marks, { recursive: true });
  fs.writeFileSync(mark, '');
  return `You are editing ${path.basename(file)}, ${row.why}. Load the ${row.skill} skill with the Skill tool before this edit ` +
    `(or read foam3/.claude/skills/${row.skill}/SKILL.md; /foam3-traps:link-foam3-skills links foam3's skills into this repo).`;
}

module.exports = { classAnswer, skillHint, nameAsked, searchesFoam3 };
