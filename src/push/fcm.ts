import { isStateKind, type DeliveryEvent } from "../domain-events.js";
import { fcmSendRequest, fcmTokenRequest, readFcmToken, type FcmSenderOptions, type FcmToken } from "./fcm-requests.js";
import type { PushDevice, PushResult, PushSender } from "./types.js";

// How long Google gets to answer the token exchange or one send. The same 10
// seconds the weekly check gives it (push/check.ts). Without a limit a
// connection that stops answering held the send, and every push queued behind
// it in the same batch, until the runtime gave up minutes later. A send that
// runs out of time throws, and the dispatcher logs it, counts it as failed and
// moves on to the next device, the same as any other transport error.
export const FCM_TIMEOUT_MS = 10_000;

type TokenResult = FcmToken | { status: number };
type FcmErrorResponse = { error: { code?: number; status?: string; message?: string } };

export class FcmSender implements PushSender {
  private cachedToken: FcmToken | null = null;

  constructor(private readonly options: FcmSenderOptions) {}

  async send(device: PushDevice, event: DeliveryEvent): Promise<PushResult> {
    const token = await this.accessToken();
    if ("status" in token) {
      return { status: token.status, stale: false };
    }
    const response = await this.options.fetch(
      fcmSendRequest(this.options.projectId, token.value, fcmPayload(device, event), this.options.timeoutMs ?? FCM_TIMEOUT_MS),
    );
    return { status: response.status, stale: false };
  }

  private async accessToken(): Promise<TokenResult> {
    const now = this.options.clock.now();
    if (this.cachedToken !== null && now < this.cachedToken.refreshAt) {
      return this.cachedToken;
    }
    const response = await this.options.fetch(fcmTokenRequest(this.options, now, this.options.timeoutMs ?? FCM_TIMEOUT_MS));
    const body = await responseJson(response);
    if (!response.ok) {
      return { status: isFcmErrorResponse(body) ? body.error.code ?? response.status : response.status };
    }
    const token = readFcmToken(body, now);
    if (token === null) return { status: response.status };
    this.cachedToken = token;
    return token;
  }
}

function fcmPayload(device: PushDevice, event: DeliveryEvent): Record<string, unknown> {
  // api.md §5.2. A state push says the incident was handled somewhere else. It
  // carries the incident and the kind and nothing more: no priority, no title,
  // no body, nothing the app could ring on. Its ttl is 60 seconds, because a
  // stop that arrives after the phone stopped ringing is useless.
  const state = isStateKind(event.kind);
  return {
    message: {
      token: device.pushToken,
      android: {
        priority: "high",
        collapse_key: event.incidentId ?? event.messageId,
        ttl: state ? "60s" : `${event.maxRingS}s`,
      },
      data: {
        ...(event.incidentId === null ? {} : { incident_id: event.incidentId }),
        server: event.server,
        kind: event.kind,
        ...(state ? {} : { priority: String(event.priority) }),
        // Epoch seconds as a string, because every FCM data value is a string.
        ...(event.ringUntil === null ? {} : { ring_until: String(event.ringUntil) }),
        ...(!state && event.relayContent === "full" ? { title: event.title, body: event.body } : {}),
      },
    },
  };
}

async function responseJson(response: Response): Promise<unknown> {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

function isFcmErrorResponse(value: unknown): value is FcmErrorResponse {
  return isRecord(value) && isRecord(value.error)
    && (value.error.code === undefined || typeof value.error.code === "number")
    && (value.error.status === undefined || typeof value.error.status === "string")
    && (value.error.message === undefined || typeof value.error.message === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
