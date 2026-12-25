---
"owlgate": patch
---

Pushing a reviewed commit to a branch of `origin` now publishes `owlgate/review` by itself, so `owlgate review --sync-only` is needed only when that did not work. When `--sync-only` cannot publish a PASS but a plain `owlgate review` can, the refusal says so. OwlGate also collects its reviewers' mail faster, so Orca sends fewer reminders for mail that is already handled.
