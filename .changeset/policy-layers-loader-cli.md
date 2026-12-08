---
"owlgate": minor
---

Implement three-layer policy loading (`default` < global `~/.config/owlgate/policy.yaml` / `%APPDATA%\owlgate\policy.yaml` < repo `.owlgate/policy.yaml`) with partial overlay schema validation (`policy-overlay.schema.json`, requires OwlGate `>= 1.3.0`), per-field provenance (`fieldSources`), `layers`, canonical `cross_family` normalization, fail-closed hook handling on malformed global files, overlay-aware commit policy diff detection, Oracle cross-family output in `policy test`, and `status --include-policy` layer provenance and hashes.
