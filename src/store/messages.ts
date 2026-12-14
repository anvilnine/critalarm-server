import type Database from "better-sqlite3";
import type { MessageRecord } from "../incident/types.js";

export const MESSAGE_COLUMNS = "id, topic_id, incident_id, title, body, priority, tags, click, markdown, created_at";

export type MessageRow = {
  id: string;
  topic_id: string;
  incident_id: string | null;
  title: string;
  body: string;
  priority: number;
  tags: string;
  click: string | null;
  markdown: number;
  created_at: number;
};

export function messageRecord(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    topicId: row.topic_id,
    incidentId: row.incident_id,
    title: row.title,
    body: row.body,
    priority: row.priority,
    tags: JSON.parse(row.tags) as string[],
    click: row.click,
    markdown: row.markdown === 1,
    createdAt: row.created_at,
  };
}

export function insertMessage(db: Database.Database, message: MessageRecord): void {
  db.prepare(`INSERT INTO messages (${MESSAGE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    message.id, message.topicId, message.incidentId, message.title, message.body,
    message.priority, JSON.stringify(message.tags), message.click, message.markdown ? 1 : 0, message.createdAt,
  );
}
