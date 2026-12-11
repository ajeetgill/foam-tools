---
description: Check every commit in this repo with agent-checks (writes two git hooks and sets core.hooksPath, after asking)
allowed-tools: Bash(node:*), Bash(git config:*)
---

Set up the agent-checks commit gate in this repo. Change nothing before the person says yes.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/install-git-hooks.js"` from the repo. It changes nothing. It prints:
   - what `core.hooksPath` is now;
   - the two hook files it would write (`pre-commit`, `pre-merge-commit`) in `<git common dir>/agent-checks/hooks/`, with their full text;
   - any hooks that would stop running.
2. Show the person all of that output as it is. Then say in plain words:
   - every commit, and every merge into the main branch, will run the checks; a commit with an error finding is stopped;
   - the setting is shared by every worktree of this repo;
   - to turn it off later: `git config --unset core.hooksPath`.
   If hooks would stop running, name them and say so before you ask.
3. Ask: "Install these two git hooks and set core.hooksPath?" Wait for a clear yes.
4. On yes, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/install-git-hooks.js" --write` and show its output.
   On anything else, change nothing and say that nothing changed.
