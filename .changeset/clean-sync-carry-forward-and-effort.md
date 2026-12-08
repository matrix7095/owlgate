---
"owlgate": minor
---

Remove default `effort: xhigh` overrides from `policy/default.yaml` so Reviewer honors the user's configured model effort (with explicit effort provenance and `owlgate doctor` warnings for repo policy overrides), and reactivate `INV-16` (ADR-0005) with whitespace-sensitive clean-sync `PASS` carry-forward for `owlgate review` and `owlgate check-push` across unrelated `main` merges/rebases (with `--force` opt-out). Also harden overruled finding ID-collision handling and block arbitration on superseded review cases.
