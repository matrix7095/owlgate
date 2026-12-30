---
"owlgate": patch
---

When `owlgate config promote` fails, report which policy files were written and how to check both layers before retrying. An error writing the repository file can leave the new global defaults in effect.
