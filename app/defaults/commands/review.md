---
description: Review the uncommitted changes for bugs
---
Review the uncommitted changes in this git repository ($ARGUMENTS).

1. Run `git status` and `git diff HEAD` to see every change.
2. For each changed file, read enough of the surrounding code to judge it.
3. Look for real bugs: wrong logic, unhandled errors, edge cases, security issues (injection, secrets, unsafe input), broken callers, missing tests. Skip style nitpicks.
4. Use a `verify` subagent to run the tests or build if the project has them.

Report findings ranked most severe first, each with file:line, what goes wrong and a concrete fix. If you find nothing real, say so.
