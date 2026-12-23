---
"owlgate": patch
---

Close gaps in plan approvals. A plan no longer passes the round limit while another open blocker was left out, and `data.stillOpen` names that blocker. `owlgate pause` now also stops a retry and a review that waited for a slot. Two clones of one repository no longer share answers for the same plan file. `oracle plan` returns an old approval only while `owlgate review` still accepts it, so an amended or rebased approval commit needs a new one. Changes to an owner decision or to your own plan rubrics now lead to a new review.
