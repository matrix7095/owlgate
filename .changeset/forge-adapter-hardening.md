---
"owlgate": patch
---

`owlgate init` no longer replaces the branch's other required checks when it cannot read them first, and no longer stops on a network error while adding `owlgate/review`. HTTPS remotes with a user name and a custom port, and `ssh://` remotes, now resolve the right forge host and repository.
