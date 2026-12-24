import { X509Certificate } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isPlainObject } from "../../kernel/utils.js";

/** The owner's settings for reading the status of a host through a forwarded port. Each side trusts one certificate, the one of the other side. */
export const FORWARD_FLAG = "--owlgate-status-forward-v1", LOOPBACK = "127.0.0.1", STATUS_PATH = "/v1/status/";
export const forwardDir = (): string => join(homedir(), ".config", "owlgate", "forward");

export function readForwardConfig(dir: string): { readonly port: number; readonly config: Record<string, unknown> } {
  const config: unknown = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  if (!isPlainObject(config)) throw new Error("Invalid forward configuration");
  const { port } = config;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid loopback port");
  return { port, config };
}

export function readForwardCredentials(dir: string) {
  const keyPath = join(dir, "key.pem");
  if (process.platform !== "win32" && (statSync(keyPath).mode & 0o077) !== 0) throw new Error("Private key must be owner-only");
  const cert = readFileSync(join(dir, "cert.pem")), peer = new X509Certificate(readFileSync(join(dir, "peer.pem")));
  if (peer.ca || new X509Certificate(cert).fingerprint256 === peer.fingerprint256) throw new Error("Expected a distinct peer leaf certificate");
  return { peer: peer.fingerprint256, tls: { key: readFileSync(keyPath), cert, ca: peer.toString(), rejectUnauthorized: true, minVersion: "TLSv1.3" } } as const;
}
