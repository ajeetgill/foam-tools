// The foam3 pack's hints, through agent-checks' PreToolUse hook: a foam3 class looked up by name gets its id and
// path, and an edit of a test or a view gets the foam3 skill to load. Advice only, never a block.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repo, CONFIG } = require('./support.js');

const FOAM3_FILES = {
  'foam3/src/foam/u2/view/ChoiceView.js': "foam.CLASS({\n  package: 'foam.u2.view',\n  name: 'ChoiceView',\n});\n",
  'foam3/src/foam/u2/Element2.js': "foam.CLASS({\n  package: 'foam.u2',\n  name: 'Element',\n});\n",
  'foam3/src/a/Twin.js': "foam.CLASS({\n  package: 'a',\n  name: 'Twin',\n});\n",
  'foam3/src/b/Twin.js': "foam.CLASS({\n  package: 'b',\n  name: 'Twin',\n});\n",
  'foam3/src/foam/lang/Thing.java': 'package foam.lang;\npublic class Thing {}\n'
};

function setup(t) {
  const r = repo(t);
  r.commit({ '.claude/checks.config.js': CONFIG, ...FOAM3_FILES });
  const marks = fs.mkdtempSync(path.join(os.tmpdir(), 'foam-hints-'));
  t.after(() => fs.rmSync(marks, { recursive: true, force: true }));
  let n = 0;
  const hook = (tool_name, tool_input, extra = {}) => {
    const x = r.script('scripts/hook.js', [ 'PreToolUse' ], { input: JSON.stringify({ cwd: r.dir, session_id: 's' + ( n++ ), tool_name, tool_input, ...extra }), env: { FOAM3_TRAPS_HINT_DIR: marks } });
    assert.strictEqual(x.code, 0, x.err);
    return x.out ? JSON.parse(x.out).hookSpecificOutput.additionalContext : '';
  };
  return { r, hook };
}

test('find -name, Glob and a name grep in foam3 get the class id and path', (t) => {
  const { hook } = setup(t);
  for ( const [ tool, input ] of [
    [ 'Bash', { command: 'find foam3/src -name "ChoiceView.js"' } ],
    [ 'Bash', { command: "find foam3/src -name 'ChoiceView*'" } ],
    [ 'Glob', { pattern: 'foam3/src/**/ChoiceView.js' } ],
    [ 'Bash', { command: "grep -rln \"name: 'ChoiceView'\" foam3/src" } ],
    [ 'Grep', { pattern: "name: 'ChoiceView'", path: '/x/foam3/src', output_mode: 'files_with_matches' } ],
    [ 'Bash', { command: 'grep -rl "foam.u2.view.ChoiceView" foam3/src' } ]
  ] ) {
    const m = hook(tool, input);
    assert.match(m, /foam\.u2\.view\.ChoiceView is at foam3\/src\/foam\/u2\/view\/ChoiceView\.js/, JSON.stringify(input));
    assert.match(m, /search will still run/);
  }
});

test('a class in a file of another name, a Java class, and several matches', (t) => {
  const { hook } = setup(t);
  assert.match(hook('Bash', { command: "grep -rln \"name: 'Element'\" foam3/src" }), /foam\.u2\.Element is at foam3\/src\/foam\/u2\/Element2\.js/);
  assert.match(hook('Glob', { pattern: 'foam3/src/**/Thing.java' }), /foam\.lang\.Thing is at foam3\/src\/foam\/lang\/Thing\.java/);
  const twin = hook('Bash', { command: 'find foam3/src -name Twin.js' });
  assert.match(twin, /a\.Twin is at foam3\/src\/a\/Twin\.js/);
  assert.match(twin, /b\.Twin is at foam3\/src\/b\/Twin\.js/);
});

test('no answer for a name foam3 does not have, a text grep, our own code, an edit or a build', (t) => {
  const { hook } = setup(t);
  for ( const [ tool, input ] of [
    [ 'Bash', { command: 'find foam3/src -name "NoSuchClass.js"' } ],
    [ 'Bash', { command: "grep -rn \"name: 'ChoiceView'\" foam3/src" } ],
    [ 'Grep', { pattern: "name: 'ChoiceView'", path: '/x/foam3/src', output_mode: 'content' } ],
    [ 'Bash', { command: 'find src -name ChoiceView.js' } ],
    [ 'Bash', { command: "sed -i '' 's/a/b/' foam3/src/foam/u2/view/ChoiceView.js" } ],
    [ 'Bash', { command: 'find foam3/src -name ChoiceView.js > /tmp/x.txt' } ]
  ] ) assert.strictEqual(hook(tool, input), '', JSON.stringify(input));
});

test('an answer is logged in the event log', (t) => {
  const { r, hook } = setup(t);
  hook('Glob', { pattern: 'foam3/src/**/ChoiceView.js' });
  const log = fs.readFileSync(path.join(r.dir, '.git', 'harness', 'events.jsonl'), 'utf8');
  assert.match(log, /"hook":"before-lookup","result":"advised".*"detail":"foam3-class"/);
});

test('an edit of a test or a view names the foam3 skill to load, once per session per skill', (t) => {
  const { hook } = setup(t);
  const edit = (file, session) => hook('Edit', { file_path: file }, { session_id: session });
  assert.match(edit('/r/src/a/test/FooTest.js', 'one'), /foam-test-builder.*foam3\/\.claude\/skills\/foam-test-builder\/SKILL\.md/s);
  assert.strictEqual(edit('/r/src/a/test/BarTest.js', 'one'), '', 'once per session');
  assert.match(edit('/r/src/a/view/CardView.js', 'one'), /foam-view-builder/);
  for ( const f of [ '/r/foam3/src/foam/u2/View.js', '/r/docs/a.md', '/r/src/a/Thing.js', '/r/src/a/dao/ThingDAO.js' ] ) assert.strictEqual(edit(f, 'two'), '', f);
});

test('no skill hint when the session already loaded that skill', (t) => {
  const { r, hook } = setup(t);
  const transcript = path.join(r.dir, 't.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { content: [ { type: 'tool_use', name: 'Skill', input: { skill: 'foam-view-builder' } } ] } }) + '\n');
  assert.strictEqual(hook('Write', { file_path: '/r/src/a/CardView.js' }, { transcript_path: transcript }), '');
});
