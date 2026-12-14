# Read-only panel status over an Orca port forward

OwlGate can carry a compact status snapshot over an existing [Orca port forward](https://orca.dev/docs/ssh#port-forwarding). This is optional. Without a binding, the plugin continues using the paired terminal. Both listeners must stay on loopback. Do not publish a port, change the firewall or copy Orca pairing credentials.

## Trust boundary

Use this only between machines and accounts you control. The client can see the **entire host's compact status**, including policy, worktree history and project reports, just like `status --all --include-policy --compact`. The root list limits which checkout can be selected for policy and Git inspection. It does not isolate project data. Only allow trusted checkouts. Git may invoke locally configured helpers.

The service accepts only a fixed GET route with an exact configured root, opens the existing SQLite database read-only, skips badge reconciliation and never runs a delegation script. Script policies use the normal terminal path. No generic command, file or write endpoint exists. Writes and agent operations always use Orca. Keep the host account and its config directory private. Both peers verify a dedicated self-signed leaf certificate. Use unique keys per pair. A changed certificate, runtime or port requires checking the binding again.

## Configure one pair

1. On the CLI host create `~/.config/owlgate/forward/server`. On the desktop create `~/.config/owlgate/forward/<runtimeId>`. Use the desktop user's home, including on Windows. Obtain the environment name, id and runtimeId from `orca environment list --json` and `orca status --environment <name> --json` (the latter reports `result.runtime.runtimeId`). Never share the complete environment file. The client checks the selected name and both ids against the saved pairing.
2. In each directory generate a separate key and certificate. Use owner-only directories and keys (0700 and 0600 on Unix, private user ACL on Windows). These examples require OpenSSL. Run once in empty directories. Exchange only the public `cert.pem` files over a trusted channel, saving the other machine's certificate as `peer.pem`. Never transfer `key.pem`.

On the CLI host:

```sh
umask 077
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 180 \
  -subj /CN=owlgate-server -addext basicConstraints=critical,CA:FALSE \
  -addext extendedKeyUsage=serverAuth -addext subjectAltName=IP:127.0.0.1 \
  -keyout key.pem -out cert.pem
```

On the desktop:

```sh
umask 077
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 180 \
  -subj /CN=owlgate-client -addext basicConstraints=critical,CA:FALSE \
  -addext extendedKeyUsage=clientAuth -keyout key.pem -out cert.pem
```

3. Put a `config.json` in each directory. The host takes canonical absolute Git roots. Use the checkout path the plugin actually selects. Examples:

Host:

```json
{"port":18765,"roots":["/home/me/projects/example"]}
```

Desktop:

```json
{"port":18765,"name":"dev","envId":"replace-with-environment-id","runtimeId":"replace-with-runtime-id"}
```

4. On the host start `owlgate --owlgate-status-forward-v1` in the foreground with the same account and ledger as your normal CLI. This internal entry point is version-matched to the plugin. No service is installed. In the paired workspace's **Ports** panel forward the host's `127.0.0.1:18765` to the desktop's `127.0.0.1:18765`. If the local port changes, verify the destination and update only the desktop port. The CLI's `orca ports` lists ports but does not create this rule.
5. Refresh a configured remote checkout. Look for `cmd=status forward` and `spawns=0` in the worker's `remote.exec` diagnostics. Workspace discovery and other commands can still start processes. Connection failures back off from one second up to 30 seconds. A denied checkout falls back for 30 seconds without putting other checkouts on cooldown. The plugin retains its regular refresh schedule and agent events. A forward cannot restore connectivity while the underlying Orca connection is down.

## How updates arrive

The worker keeps one response base per authenticated connection identity and selected checkout. The server recomputes status before confirming an unchanged response (HTTP 304). Otherwise it sends current metadata, changed worktrees and updated timers and token counts. The worker checks the complete reconstructed response against its SHA-256 digest and validates the CLI output. A missing base, changed credentials or failed validation requires a complete read. Older clients still get a regular gzip response.

The active checkout can wait for a change hint through a separate authenticated connection. Each wait lasts up to 20 seconds. The server compares SQLite data versions on the same read-only connection, with a new generation after reopening the database. A hint carries no timeline data. The visible panel requests current data and coalesces bursts. Hidden panels defer refreshing until visible. Watches expire without ongoing reads. Git, policy, transcript and clock changes still rely on regular refreshes. No write uses this protocol.

The diagnostics counters `bytes`, `computeMs` and `delta` show compressed response body size, server status computation time and whether the previous snapshot was reused. Zero bytes means that the server validated unchanged content. It excludes HTTP headers, TLS and tunnel overhead. An early `snapshot.preview` is read-only and only contains the requested worktree. The final `v1.snapshot` includes project discovery and is a separate timing.

For a repeatable comparison, use the same checkout and CLI version, start with one complete status response and collect at least 20 more reads. Compare the median and 95th percentile separately for cold and reused connections. For the transport-only comparison, alternate one client that sends no validators with one that sends its previous validators. Include request and response headers when comparing traffic. Check the returned worktree IDs, state, timestamps and row counts. Report failures and fallbacks separately.

## Removal and rotation

Stop the host process, remove the dedicated rule in Ports and remove the desktop binding. Restart the plugin to immediately release cached connections. To rotate, stop both ends, repeat the certificate exchange with fresh keys, and restart. Replace certificates before expiry. Do not reuse a peer certificate for another pairing.
