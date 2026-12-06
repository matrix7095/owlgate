# Live Forge E2E Tests

Container-based end-to-end tests against real Gitea, Forgejo, and GitLab CE instances (push, attestation tag, `pre-receive`, CI check, conditional merge).
Excluded from offline PR unit suite (`vitest.config.ts`); executed on `adapters/forge/**` and `templates/**` changes and nightly.
