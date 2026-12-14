import type { MessageRecord } from "../incident/types.js";
import type { NtfyMessage } from "./types.js";

export const MESSAGE_LIFETIME_S = 43_200;

// api.md §1.6. Publish, poll and incident history use the same ntfy field order.
export function ntfyMessage(topic: string, message: MessageRecord): NtfyMessage {
  return {
    id: message.id,
    time: message.createdAt,
    expires: message.createdAt + MESSAGE_LIFETIME_S,
    event: "message",
    topic,
    title: message.title,
    message: message.body,
    priority: message.priority,
    tags: message.tags,
    ...(message.click === null ? {} : { click: message.click }),
    ...(message.markdown ? { markdown: true } : {}),
    ...(message.incidentId === null ? {} : { incident_id: message.incidentId }),
  };
}
