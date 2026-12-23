---
"owlgate": patch
---

Close four more gaps in plan approvals. An approval or a waiting confirmation no longer counts after the remote moved to another host, and a waiting confirmation or an optional plan no longer counts after its commit was amended or rebased. If Oracle approves a plan without answering every open blocker, it is asked once more, and otherwise the plan stays in rework and `data.stillOpen` names what is missing. Open plans that were judged before 5.2.0 need one new review.
