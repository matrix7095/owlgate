# Live Forge E2E Tests

Container-based end-to-end tests against real GitHub, GitLab CE, and Gitea/Forgejo instances (`owlgate/review` commit status write/read, required status check setup, and PR metadata lookup).
Excluded from offline PR unit suite (`vitest.config.ts`); executed on `adapters/forge/**` and `templates/**` changes.
