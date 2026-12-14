export interface Clock {
  now(): number;
}

export interface IdGenerator {
  message(): string;
  incident(): string;
  timer(): string;
}

export const deliveryKinds = ["open", "repeat", "reopen", "p4", "p5", "ack", "close", "expire"] as const;

export interface DeliveryEvent {
  kind: (typeof deliveryKinds)[number];
  topicHash: string;
  topic: string;
  incidentId: string | null;
  messageId: string;
  priority: 4 | 5;
  maxRingS: number;
  // api.md §5.1. The last second a phone may ring for this incident on its
  // own: opened_at + max_ring_s. A reopen moves it. Null on a push with no
  // incident behind it and on the three state kinds, which never ring.
  ringUntil: number | null;
  server: string;
  title: string;
  body: string;
  critical: boolean;
  relayContent?: "none" | "full";
  // The account that owns the topic. Set by whoever builds the event when the
  // message is not stored in this database, which is every relayed push
  // (api.md §4.1). Absent means the dispatcher resolves it from the message.
  accountId?: string;
}

export interface StoredMessageInput {
  title: string;
  body: string;
  priority: 5;
  tags: readonly string[];
  click: string | null;
  markdown: boolean;
}

export interface CriticalPublication {
  topicId: string;
  topicHash: string;
  topic: string;
  baseUrl: string;
  repeatIntervalS: number;
  maxRingS: number;
  deskTimerS: number;
  message: StoredMessageInput;
  relayContent?: "none" | "full";
}

export const incidentStates = ["open", "acked", "closed", "expired"] as const;
export type IncidentState = (typeof incidentStates)[number];

export interface MessageRecord {
  id: string;
  topicId: string;
  incidentId: string | null;
  title: string;
  body: string;
  priority: number;
  tags: string[];
  click: string | null;
  markdown: boolean;
  createdAt: number;
}

export interface IncidentRecord {
  id: string;
  topicId: string;
  state: IncidentState;
  openedAt: number;
  ackedAt: number | null;
  closedAt: number | null;
  lastMessageAt: number;
  updatedAt: number;
}

export interface IncidentWithMessages extends IncidentRecord {
  topic: string;
  messages: MessageRecord[];
}

export interface IncidentFilter {
  state?: IncidentState;
  topic?: string;
  limit?: number;
  // api.md §3.2. A unix timestamp in seconds, exclusive, on updated_at.
  since?: number;
  // api.md §4.2. Oldest opened_at a relay or hosted server still shows.
  openedAfter?: number;
}
