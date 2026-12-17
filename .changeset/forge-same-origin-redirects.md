---
"owlgate": patch
---

Forge API reads and the branch-protection update now follow a redirect only within the same origin. Before, a self-hosted GitLab or Gitea server that redirected to another host received the token there too. A redirect elsewhere now counts as a failed request, so `owlgate init` gives the manual steps instead.
