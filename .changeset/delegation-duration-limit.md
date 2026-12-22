---
"owlgate": patch
---

`owlgate presence resting --for` and `owlgate presence online --for` now reject durations longer than 36500 days with a clear message. A very long value such as `99999999999d`, on the command line or in `delegation.default_lease_ttl`, used to fail with "Invalid time value".
