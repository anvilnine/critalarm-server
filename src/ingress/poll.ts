import type Database from "better-sqlite3";
import { MESSAGE_COLUMNS, messageRecord, type MessageRow } from "../store/messages.js";
import { MESSAGE_LIFETIME_S, ntfyMessage } from "./message.js";

type PollSince = { timestamp: number; inclusive: boolean } | "all" | { messageId: string };

export function pollSince(value: string | undefined, now: number): PollSince {
  if (value === undefined) return { timestamp: now - MESSAGE_LIFETIME_S, inclusive: true };
  if (value === "all") return "all";
  if (/^\d+$/.test(value)) return { timestamp: Number(value), inclusive: false };
  const duration = /^(\d+)([smhd])$/.exec(value);
  if (duration !== null) {
    const unit = { s: 1, m: 60, h: 3_600, d: 86_400 }[duration[2] as "s" | "m" | "h" | "d"];
    return { timestamp: now - Number(duration[1]) * unit, inclusive: true };
  }
  return { messageId: value };
}

export function pollBody(
  db: Database.Database,
  topic: { id: string; name: string },
  since: PollSince,
  cutoff?: number,
): string {
  const clauses = ["topic_id = ?"];
  const parameters: (string | number)[] = [topic.id];
  if (since !== "all") {
    if ("messageId" in since) {
      const boundary = db.prepare("SELECT created_at, rowid AS sequence FROM messages WHERE topic_id = ? AND id = ?")
        .get(topic.id, since.messageId) as { created_at: number; sequence: number } | undefined;
      if (boundary === undefined) return "";
      clauses.push("(created_at > ? OR (created_at = ? AND rowid > ?))");
      parameters.push(boundary.created_at, boundary.created_at, boundary.sequence);
    } else {
      clauses.push(since.inclusive ? "created_at >= ?" : "created_at > ?");
      parameters.push(since.timestamp);
    }
  }
  if (cutoff !== undefined) {
    clauses.push("created_at > ?");
    parameters.push(cutoff);
  }

  const rows = db.prepare(
    `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE ${clauses.join(" AND ")} ORDER BY created_at ASC, rowid ASC`,
  ).all(...parameters) as MessageRow[];
  return rows.map((row) => JSON.stringify(ntfyMessage(topic.name, messageRecord(row))) + "\n").join("");
}
