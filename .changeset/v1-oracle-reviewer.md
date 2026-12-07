---
"owlgate": major
---

Refactor owlgate into the v1.0.0 Oracle + Reviewer policy layer built on Orca orchestration and forge required commit statuses (`owlgate/review`). Removes legacy isolated worker process launchers, HMAC tag attestations, merge takeover, and v0 CLI commands (`submit`, `plan-review`, `decision`, `verify-push`, `attest`, `merge`, `ketchup`, etc.) in favor of `owlgate review`, `owlgate oracle`, `owlgate policy test`, `owlgate why`, `owlgate check-push`, and `owlgate report`.
