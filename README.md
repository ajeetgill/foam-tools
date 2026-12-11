# foam-tools

Claude Code plugins for foam3 development and for checking an agent's work. This repo is the `foam-tools`
marketplace. It holds two plugins itself and lists a third from its own repo.

| Plugin | What it does | Where it lives |
|---|---|---|
| `agent-checks` | Checks the lines a change adds and the end of each turn, in any git repo. | `plugins/agent-checks` |
| `foam3-traps` | Catches known foam3 traps, on top of `agent-checks`: trap rules, class lint, test gate. | `plugins/foam3-traps` |
| `foam-type-check` | Type-checks foam3 model code after each edit. | [ajeetgill/foam-type-check](https://github.com/ajeetgill/foam-type-check) |

Rules are rows. A repo names the rule packs it uses in `.claude/checks.config.js`; a pack is a plain module that
exports rows.

## Install

In Claude Code, add the marketplace once:

```
/plugin marketplace add ajeetgill/foam-tools
```

Then install the plugins you want:

```
/plugin install foam3-traps@foam-tools
/plugin install foam-type-check@foam-tools
```

`foam3-traps` brings `agent-checks` with it, as its dependency. For a repo that is not a foam3 app, install only
`agent-checks@foam-tools`.

Then start a new session in your repo. The first session shows a one-time note that names the setup commands.

### Moving from the old address

The marketplace used to be added with `/plugin marketplace add ajeetgill/foam-type-check`. That address now lists
only `foam-type-check`. Both addresses use the name `foam-tools`, so remove the old one first:

```
/plugin marketplace remove foam-tools
/plugin marketplace add ajeetgill/foam-tools
```

Then install your plugins again.

## What each plugin does

### agent-checks

- **Commit gate.** Once you run `/agent-checks:install-git-hooks`, git runs the checks on every commit, and on
  every merge into `main` or `master`. A finding at error level stops the commit. Each finding names the file,
  the line, the rule and the fix.
- **Generic rules.** A code file over its line limit may not grow (800 lines, 1,500 for a test). A test that
  waits a fixed time (`wait(100)`, `setTimeout(..., 100)`) is blocked; a fixed `Thread.sleep` is a warning. One word per thing in text people read, when the config lists words.
- **Turn-end check.** When Claude ends a turn by asking something with an obvious answer ("want me to start?"),
  the Stop hook logs a warning. With the generic rules it never blocks. A repo pack may add rows that block.
- **Hints.** Before some tool calls, advice is added to Claude's context (for example: quote a glob after
  `grep --include=`). Hints never block.
- **Event log and scorecard.** Every check writes one line to `<git common dir>/harness/events.jsonl`. The
  scorecard counts commits checked and blocked, the rules that fired, `lint-ok` overrides and turn-end warnings.
- **Agent and skill.** The `harness-reviewer` agent and the `harness-rounds` skill: a regular review of what the
  checks caught and what they got wrong.

### foam3-traps

- **foam3 rules on added lines**, for example: `window.confirm` in a view, a clickable `span`, a `.delete.`
  permission (foam3 checks `.remove.`), a `test(true, ...)` that always passes.
- **Class lint** at each commit. foam3's own build tool loads every model of your app, and the lint checks the
  classes for traps a build only shows by failing: a constant that clashes with a property, a property that hides
  a `foam.u2.Element` method, a property named `x` or `y` on a Java class.
- **Test registration gate.** A new test must be in its folder's `pom.js` and `tests.jrl`.
- **Test-run check.** After a foam3 test run (`build.sh` with `server-tests:` or `client-tests:`), the log is read. A run
  where a test failed, did not run or was skipped is told to Claude, whatever the exit code said.
- **CSS audit engine**, off until you name a rules file. It needs a foam3 whose `foam.u2.parse.CSSParser` has
  `parse()` and `parseValue()` (foam3's `development` branch has them).
- **Hints** before a build or a lookup.
- **The `foam3-reviewer` agent**, for a review of one change.
- `/foam3-traps:link-foam3-skills` links the Claude Code skills that foam3 ships into your repo.

## The two commands

Both show what they would change, and ask before they change anything.

- `/agent-checks:install-git-hooks` writes two git hooks (`pre-commit`, `pre-merge-commit`) and sets
  `core.hooksPath`. Every worktree of the repo shares the setting. To turn the checks off:
  `git config --unset core.hooksPath`.
- `/foam3-traps:link-foam3-skills` links each skill in `foam3/.claude/skills` into `.claude/skills`. A skill
  that is already there is left as it is. To undo: delete the links.

A line that is right on purpose carries `// lint-ok: <rule> <why>`, on that line. The why is required.

The scorecard, run from the repo:

```sh
node "$(cat "$(git rev-parse --git-common-dir)/agent-checks/plugin-root")/scripts/scorecard.js" [--since 2026-01-05] [--json]
```

## The config: `.claude/checks.config.js`

With no config file, the checks run with defaults: the generic pack, and every pack of each other checks plugin
that is installed. The config is a JavaScript file, not JSON, because a rule row can hold a function.

```js
module.exports = {
  packs: [ 'agent-checks/generic', 'foam3-traps/foam3', './tools/our-rules.js' ],
  roots: [ 'src' ],
  words: [ { old: 'Folder', new: 'Project', re: /\bfolders?\b/gi } ],
  options: {
    exclude: [ 'vendor' ],
    fileSize: { code: 800, test: 1500, skip: [ /^gen\// ] }
  }
};
```

| Key | What it does | Default |
| --- | --- | --- |
| `packs` | The rule packs: `<plugin>/<pack>`, a path from the repo top that starts with `./`, or a pack object | generic, then the packs of every installed checks plugin |
| `roots` | The source folders the rules read | the whole repo (foam3-traps: `src`) |
| `words` | One word per thing: `{ old, new, re, nounOnly?, unless? }` | none |
| `options.exclude` | Paths the commit checks skip | none |
| `options.fileSize` | `{ code, test, skip }` for the file size rule | 800, 1500, `vendor/` and `node_modules/` |
| `options.gatedMergeBranches` | Branches whose merges are checked | `main`, `master` |
| `options.longCommands` | Regular expressions for commands the agent should run in the background | none |
| `options.wordsSkip` | Paths the word check skips | tests and `node_modules/` |
| `options.foam3Dir` | The foam3 folder, from the repo top | `foam3` |
| `options.classPrefix` | The class lint checks only classes whose id starts with it | every class outside foam3 |
| `options.testLists` | Files that list test names, one per line | none |
| `options.cssRules` | The CSS audit's rules file | none: the audit is off |

foam3-traps reads the last four keys.

## Writing a pack

A pack is a module that exports rows. Every key is optional.

```js
// tools/our-rules.js
module.exports = {
  name: 'ours',
  appliesTo: (root, options) => true,   // false leaves the pack out in that repo
  lineRows: [
    { id: 'no-console', files: (f) => /^src\/.*\.js$/.test(f), re: /\bconsole\.log\(/,
      why: 'use the logger, not console.log' }
  ],
  fileRows: [],      // { id, check(file, text, ctx), warn?, why }: false, true, a detail, or [{ line, text }]
  stopRows: [],      // checks on the agent's last message
  hints: [],         // { id, tool, check(input, ctx) } -> advice text, or ''
  commitChecks: [],  // { id, run({ root, config }) } -> { ok, text }
  scoreSources: []   // { id, label, read({ since, root }) } -> a line for the scorecard
};
```

A line row is `{ id, files(path), re, skip?, when?(text, match, ctx, file, line), warn?, why }`. With
`warn: true` it reports without blocking. The full row shapes are at the top of `plugins/agent-checks/lib/rules.js`
and `plugins/agent-checks/lib/stop.js`.

Two packs may not use the same row id: loading the config fails, and the message names both packs.

## Tests

```sh
npm test
```

Node 20 or later, no dependencies. The tests that load foam3 itself (the class lint and the CSS audit) need a
foam3 checkout. Without one they are skipped:

```sh
FOAM3_DIR=/path/to/foam3 npm test
```

`scripts/private-scan.js` runs on every commit of this repo (`scripts/git-hooks`). It checks shapes such as e-mail
addresses and home folder paths, and also the words of a plain list kept outside the repo, one per line, named by
`git config agent-checks.privateWords <file>` or `AGENT_CHECKS_PRIVATE_WORDS`.

## Licence

Apache-2.0. See `LICENSE`. `foam-type-check` has its own licence in its repo.
