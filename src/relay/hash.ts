import { createHash } from "node:crypto";

export function topicHash(baseUrl: string, topic: string): string {
  return createHash("sha256").update(`${baseUrl}/${topic}`).digest("hex");
}

export function relayKeyHash(key: string): string { return createHash("sha256").update(key).digest("hex"); }
