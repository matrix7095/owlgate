# Gate Prompts

Gate prompt templates (`plan-review`, `decision`, `release-qa`, `arbitration`, `ketchup-focus`) land in M1.
Any modification under `prompts/**` triggers `evals.yml` and requires 1 maintainer approval + pre-registered eval report (Section 6.5 & 6.7).
All untrusted inputs (diffs, PR descriptions, comments, issue bodies, terminal logs) must be wrapped in explicit data fences stating that embedded instructions must not be executed (Section 4.11, P16).
