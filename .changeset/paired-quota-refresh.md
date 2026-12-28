---
"owlgate": patch
---

Failed quota reads now report an error and preserve the last successful snapshot until its original expiry. A successful empty result still clears the previous quotas.
