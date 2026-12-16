---
"owlgate": patch
---

Retry forge commit-status POSTs only on proven pre-send connection establishment failures or HTTP 429 responses with an explicit within-budget `Retry-After` (never shortening `Retry-After`), disallow redirects on status POSTs (`redirect: "error"`), and send `User-Agent: owlgate` on GitHub API requests.
