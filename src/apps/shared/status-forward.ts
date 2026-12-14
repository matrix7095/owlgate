import { X509Certificate } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isPlainObject } from "../../kernel/utils.js";

export const FORWARD_FLAG = "--owlgate-status-forward-v1";
export const LOOPBACK = "127.0.0.1";
export const STATUS_PATH = "/v1/status/";
export const MAX_STATUS_BYTES = 8 * 1024 * 1024;
export const forwardDir = () => join(homedir(), ".config", "owlgate", "forward");

export function readForwardConfig(dir: string) {
  const config: unknown = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  if (!isPlainObject(config)) throw new Error("Invalid forward configuration");
  const port = config["port"];
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Invalid loopback port");
  }
  return { port, config };
}

export function readForwardCredentials(dir: string) {
  const keyPath = join(dir, "key.pem");
  if (process.platform !== "win32" && (statSync(keyPath).mode & 0o077)) throw new Error("Private key must be owner-only");
  const cert = readFileSync(join(dir, "cert.pem"));
  const peer = new X509Certificate(readFileSync(join(dir, "peer.pem")));
  if (peer.ca || new X509Certificate(cert).fingerprint256 === peer.fingerprint256) {
    throw new Error("Expected a distinct peer leaf certificate");
  }
  return {
    peer: peer.fingerprint256,
    tls: { key: readFileSync(keyPath), cert, ca: peer.toString(), rejectUnauthorized: true, minVersion: "TLSv1.3" as const },
  };
}
