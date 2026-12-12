---
"owlgate": patch
---

Support Orca chat sessions (`ORCA_AGENT_SESSION_ID` / `orca_session_id:<id>`) across OwlGate CLI commands (`oracle`, `review`, `dispute`, `doctor`, `remind`, and `INV-07` recursive-gate guards), author detection, and chat-mode worker lifecycle helpers; fail fast on missing Orca caller context before probing models.
