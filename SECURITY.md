# Security Policy

## Threat Model (Section 1.3 & 4.3)

`owlgate` defends against accidental bypass, agent shortcuts (`--no-verify`), stale verdicts, self-review, prompt injection in untrusted diffs/comments, and model hallucinations.
It explicitly does **not** defend against a malicious local process running under the user's own OS account that can read local key files directly.

## Key Management

- Repository signing keys live at `~/.config/owlgate/keys/<owner>__<name>.key` (`0600`) and in forge CI secrets (`OWLGATE_ATTEST_KEY`).
- Keys and forge tokens are strictly excluded from all worker environments (`INV-19`).
- Rotate keys via `owlgate key rotate`; CI accepts both current and previous keys during the 24-hour rotation window.

## Emergency Break-Glass Procedure (Section 6.10)

`owlgate` provides **no built-in bypass backdoor** for server-side CI attestation failures.
If the `owlgate/attest` CI check itself suffers a platform outage:

1. A repository administrator temporarily overrides branch protection using the forge's native admin audit flow.
2. Record the commit SHA, reason, and incident link in an issue labeled `post-hoc-audit`.
3. Run retroactive review and issue a post-hoc attestation or follow-up remediation PR within 24 hours.

## Reporting Vulnerabilities

Please report security vulnerabilities privately via GitHub Security Advisories on `matrix7095/owlgate`.
