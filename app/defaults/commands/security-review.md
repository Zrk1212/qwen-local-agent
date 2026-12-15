---
description: Security review of this project or the current changes
---
Do a security review of $ARGUMENTS (default: the uncommitted changes, or the whole project if there are none).

Delegate in parallel: an `explore` subagent to find entry points that take outside input (HTTP routes, CLI args, file parsing, webhooks), and another to find secrets, keys or tokens committed in the code or config.

Check for: injection (SQL, shell, path traversal, template), missing auth or authorization checks, secrets in code, unsafe deserialization, SSRF, XSS, weak crypto, overly broad CORS or permissions, and dependency risks. Report each finding with severity, file:line, how it could be exploited and the fix. Do not change any code unless I ask.
