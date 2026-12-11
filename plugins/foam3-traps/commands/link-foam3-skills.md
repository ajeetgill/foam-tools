---
description: Link the Claude Code skills that foam3 ships (foam3/.claude/skills) into this repo's .claude/skills, after asking
allowed-tools: Bash(node:*)
---

Link foam3's own skills into this repo, so Claude Code loads them here. Change nothing before the person says yes.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/link-foam3-skills.js"` from the repo. It changes nothing. It prints:
   - the foam3 skills folder it found;
   - each skill it would link into `.claude/skills/`, and each it would leave because a skill of that name is already there.
   If it says it found no foam3 skills, show that and stop.
2. Show the person that output as it is. Then say in plain words:
   - each link points into the foam3 folder, so a foam3 update updates the skill;
   - the links are files in `.claude/skills/`: they may commit them, or add them to `.gitignore`;
   - to undo: delete the links.
3. Ask: "Link these skills into .claude/skills?" Wait for a clear yes.
4. On yes, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/link-foam3-skills.js" --write` and show its output.
   On anything else, change nothing and say that nothing changed.
