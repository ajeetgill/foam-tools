---
name: harness-rounds
description: Use when measuring whether the checks, hooks and rules around a coding agent pay for themselves, when a "harness round" or "check review" is due, when deciding to add, loosen or remove a rule, or when starting a ledger of check experiments. Gives the round loop (run, measure, review, clean up), the rules for a verdict, and an empty ledger template.
---

# Harness rounds

Each check, hook or rule around the agent is a guess about what the agent gets wrong alone. Treat each one as a
hypothesis with one number, and test it in rounds.

A round is a fixed stretch of work, for example 4 days or a week. A task is one change merged to the main branch.

Start a ledger from `ledger-template.md` (beside this file), in the repo, for example `docs/check-experiments.md`.

## The loop

1. **Run.** Work as usual. Every check logs its decision to `<git common dir>/harness/events.jsonl`.
2. **Measure.** `node <agent-checks>/scripts/scorecard.js --since <round start>` (`<agent-checks>` is the plugin's
   folder, named in `<git common dir>/agent-checks/plugin-root`) gives the hook counts: commits
   checked and blocked, the rules that fired, the `lint-ok` overrides, the Stop warnings, review rounds per task.
   Add any count your repo can make (time spent, turns that waited on a person) with its source.
3. **Review.** Judge each firing: a real catch (the code was wrong, or would have been), a false alarm (the code
   was right), or unclear. Quote the line you judged. Judge each `lint-ok` reason: is it true? Fill the round's
   table, then one verdict per hypothesis: keep, change, remove. Report at most 5 lines, and at most 3 items that
   need a person's yes.
4. **Clean up.** Without asking: remove a rule, or turn a block into a warning. With one yes from a person: a new
   rule, a warning made a block, a new line in the agent's instructions. One commit per change.
5. **Repeat.** Misses (a defect of a new kind that got past every check) become the next round's hypotheses.

The `agent-checks:harness-reviewer` agent runs steps 2 to 4.

## Rules for a verdict

- A rule with 0 real catches and 2 or more false alarms in a round, from 2 different tasks: make it a warning.
  A rule that guards against lost data or a security hole is the exception: ask a person instead.
- A rule overridden (`lint-ok`) more than once per task: loosen it.
- A rule that never fired for 3 rounds: ask whether to delete it (it may be working by being known).
- Diagnose before a verdict. For a check that missed or never fired, sample about 30 real cases and answer, with
  counts: is the count fair (does it count cases the check cannot see)? Could the agent reach the tool? Did the
  agent know (did the hint fire, does it name the right thing)? Did it work when used? Fix what the diagnosis
  finds and measure again next round. A quiet check first gets a test that plants its bad line: if that fires,
  the check is quiet because the mistake stopped.
- A hypothesis that missed its target 2 rounds in a row, after the diagnosis: change it or remove it.
- Never judge from one firing. Say "not enough data". The same for fewer than 10 cases that are not all one way:
  "3 of 4 false" is four cases, not 75%.
- Split a count by its source before judging it: a count where one worktree or one test makes up most of it is
  reported as that, not as a total.
- A round removes or merges at least as many rules, hypotheses and instruction lines as it adds. Say both numbers.
- A check that did not fire for 2 rounds is marked "regression only" (kept, no longer discussed) or removed; say
  which and why.
- When the model changes, pick the 3 oldest rules, switch each to log-only for one round, and see what gets through.
