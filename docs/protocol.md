# CLI & Plugin Wire Protocol

## Version Handshake (Section 6.3)

On startup (and before remote host sync), the Orca plugin invokes:

```sh
owlgate version --json
```

The CLI returns `protocolVersion` (integer, currently `1`) and `protocolRange` (`">=1 <2"`).
If the plugin's expected protocol version falls outside `protocolRange`, the panel displays an upgrade notice instead of guessing fields.

## Remote Terminal Framing (`--frame`, Section 3.6)

Remote hosts are queried via Orca's `terminal.create` / `terminal.read` / `terminal.close` API using `--json --frame`:

```text
@@OG-BEGIN <frame_id> <sha256_hex>
<64-char base64 lines...>
@@OG-END <frame_id>
```

- `frame_id`: `8..64` chars matching `[A-Za-z0-9_-]`.
- `sha256_hex`: lowercase SHA-256 of the raw UTF-8 JSON bytes prior to base64 encoding.
- Decoder strips ANSI escape sequences, ignores surrounding shell output, extracts lines between `@@OG-BEGIN` and `@@OG-END`, base64-decodes, and verifies SHA-256 before JSON parsing.
- Single frame limit: `<= 2000` terminal lines (~96 KiB raw payload). Larger responses return `next_cursor` for deterministic pagination.
