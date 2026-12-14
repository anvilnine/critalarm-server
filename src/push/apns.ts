import { isStateKind, type DeliveryEvent } from "../domain-events.js";
import type { Clock } from "../incident/types.js";
import { ApnsProviderToken } from "./apns-token.js";
import type { ApnsEnvironment, LiveActivityPush, LiveActivitySender, PrivateKey, PushDevice, PushResult, PushSender } from "./types.js";
import { ApnsTransports, type ApnsTransport, type ApnsTransportResponse } from "./apns-transport.js";

export interface ApnsSenderOptions {
  clock: Clock;
  teamId: string;
  keyId: string;
  privateKey: PrivateKey;
  bundleId: string;
  // Where to start when the device's own host is not known yet.
  environment: ApnsEnvironment;
  // The seam the tests replace. One transport per Apple host, so a fake can
  // answer differently for sandbox and production.
  transport?: (authority: string) => ApnsTransport;
  // The provider token to use, when another sender shares the signing key.
  // Left out, this sender keeps its own, exactly as before.
  providerToken?: ApnsProviderToken;
}

export class ApnsSender implements PushSender, LiveActivitySender {
  private readonly providerToken: ApnsProviderToken;
  // One HTTP/2 session per Apple host. The configured host is dialled up front,
  // the other one only if a token turns out to live there.
  private readonly transports: ApnsTransports;

  constructor(private readonly options: ApnsSenderOptions) {
    this.providerToken = options.providerToken ?? new ApnsProviderToken(options);
    this.transports = new ApnsTransports(options);
    this.transports.get(options.environment);
  }

  async send(device: PushDevice, event: DeliveryEvent): Promise<PushResult> {
    const now = this.options.clock.now();
    if (device.platform === "macos" && isStateKind(event.kind)) return this.sendBackground(device, event, now);
    return this.push(
      device.apnsEnvironment ?? this.options.environment,
      `/3/device/${encodeURIComponent(device.pushToken)}`,
      {
        authorization: `bearer ${this.providerToken.get(now)}`,
        "apns-topic": this.options.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-collapse-id": event.incidentId ?? event.messageId,
        "apns-expiration": String(now + event.maxRingS),
        "content-type": "application/json",
      },
      JSON.stringify(apnsPayload(event)),
    );
  }

  // api.md §5.1. An ack, a close or an expire reaches a Mac as a background
  // push, so a Mac app that is still ringing stops. It shows nothing, so it
  // goes at priority 5 and lives 60 seconds: a stop that arrives later than
  // that is no use. It goes to the same bundle id as the alarm, and finds the
  // device's Apple host the same way.
  private async sendBackground(device: PushDevice, event: DeliveryEvent, now: number): Promise<PushResult> {
    return this.push(
      device.apnsEnvironment ?? this.options.environment,
      `/3/device/${encodeURIComponent(device.pushToken)}`,
      {
        authorization: `bearer ${this.providerToken.get(now)}`,
        "apns-topic": this.options.bundleId,
        "apns-push-type": "background",
        "apns-priority": "5",
        "apns-collapse-id": event.incidentId ?? event.messageId,
        "apns-expiration": String(now + 60),
        "content-type": "application/json",
      },
      JSON.stringify(backgroundPayload(event)),
    );
  }

  async sendLiveActivity(push: LiveActivityPush): Promise<PushResult> {
    const now = this.options.clock.now();
    return this.push(
      push.apnsEnvironment ?? this.options.environment,
      `/3/device/${encodeURIComponent(push.token)}`,
      {
        authorization: `bearer ${this.providerToken.get(now)}`,
        "apns-topic": `${this.options.bundleId}.push-type.liveactivity`,
        "apns-push-type": "liveactivity",
        "apns-priority": "10",
        "content-type": "application/json",
      },
      JSON.stringify(liveActivityPayload(push, now)),
    );
  }

  // Closes every HTTP/2 session so the process can exit. Safe to call when no
  // session was ever opened.
  close(): void {
    this.transports.close();
  }

  // Sends to one host, and when that host says the token is not one of its own,
  // sends to the other host once.
  //
  // BadDeviceToken is what Apple answers for a token minted in the other
  // environment. A Debug build on the founder's phone and the TestFlight build
  // on the same phone hold tokens in different environments at the same time,
  // so one host is always wrong for one of them. Without this the push is
  // refused, nothing rings and nobody sees an error.
  //
  // A refusal never delivered anything, so the second attempt cannot double
  // ring. The result names the host that answered, and the dispatcher writes it
  // back, so a device pays for the wrong guess once.
  private async push(environment: ApnsEnvironment, path: string, headers: Record<string, string>, body: string): Promise<PushResult> {
    const first = await this.attempt(environment, path, headers, body);
    if (!wrongEnvironment(first)) return pushResult(environment, first);
    const other: ApnsEnvironment = environment === "sandbox" ? "production" : "sandbox";
    // attempt() has already logged an apns_rejected for each host it tried, so
    // a token that exists in neither leaves two lines naming both. That is a
    // bad token rather than a bad guess, and the two lines say which.
    const second = await this.attempt(other, path, headers, body);
    if (second.status >= 200 && second.status < 300) console.warn("apns_environment_switched", { from: environment, to: other, bundle_id: this.options.bundleId });
    return pushResult(other, second);
  }

  private async attempt(environment: ApnsEnvironment, path: string, headers: Record<string, string>, body: string): Promise<ApnsTransportResponse> {
    const response = await this.sendWithRetry(environment, path, headers, body);
    // Apple explains a refusal in the body, e.g. {"reason":"BadDeviceToken"}.
    // Without this line a rejected push is invisible: the dispatcher only
    // stops counting it as delivered. No path and no headers are logged,
    // because the path carries the push token.
    if (response.status >= 400) console.warn("apns_rejected", { environment, status: response.status, reason: rejectionReason(response.body) });
    return response;
  }

  // One retry, on a fresh connection, because the transport drops a failed
  // session before this runs. A connection that died while the server sat idle
  // should cost a reconnect, not a missed alarm. Exactly one retry, so a real
  // Apple outage still fails fast instead of hanging twice over.
  //
  // Only a transport failure lands here. A push Apple refuses comes back as a
  // status, not a throw, so this never retries a rejection.
  private async sendWithRetry(environment: ApnsEnvironment, path: string, headers: Record<string, string>, body: string): Promise<ApnsTransportResponse> {
    const transport = this.transports.get(environment);
    try {
      return await transport.send(path, headers, body);
    } catch (error) {
      console.warn("apns_retry", { environment, reason: error instanceof Error ? error.message : String(error) });
      return transport.send(path, headers, body);
    }
  }
}

// The one refusal that means "right token, wrong host". Everything else,
// including DeviceTokenNotForTopic and a 410 Unregistered, is a real refusal
// and trying the other host would only waste a request.
function wrongEnvironment(response: ApnsTransportResponse): boolean {
  return response.status === 400 && rejectionReason(response.body) === "BadDeviceToken";
}

function pushResult(environment: ApnsEnvironment, response: ApnsTransportResponse): PushResult {
  return { status: response.status, stale: response.status === 410, apnsEnvironment: environment };
}

function rejectionReason(body: string): string {
  if (body === "") return "";
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === "object" && parsed !== null && "reason" in parsed) return String((parsed as { reason: unknown }).reason);
  } catch {
    // Not JSON. Fall through and report whatever Apple sent.
  }
  return body;
}

function apnsPayload(event: DeliveryEvent): Record<string, unknown> {
  const isCritical = event.priority === 5 && event.critical && event.incidentId !== null;
  const full = event.relayContent === "full";
  const aps: Record<string, unknown> = {
    alert: full ? { title: event.title, body: event.body } : { title: "Crit Alarm", body: `Critical alert on ${event.topic} — open to see details` },
    "interruption-level": "time-sensitive",
    ...(full ? {} : { "mutable-content": 1 }),
    category: "INCIDENT",
  };
  // Apple denied the Critical Alerts entitlement, so this payload never asks
  // for one. APNs rejects a critical sound or a critical interruption level
  // from an app without the entitlement, which fails the whole send. A topic
  // with critical on still gets the alarm sound, played at the ringer volume
  // and silenced by the silent switch like any other notification sound.
  if (isCritical) {
    aps.sound = "alarm.caf";
    // Wakes the app so it can schedule the AlarmKit alarm. Without this iOS
    // shows the notification and never calls the app, so the phone plays a
    // sound and no alarm ever rings. The extension cannot do this job: the
    // spike in critalarm-app (docs/specs/remote-alarm-ios-spike.md) found the
    // app's background-push handler is the only path that schedules.
    aps["content-available"] = 1;
  }
  return {
    aps,
    ...(event.incidentId === null ? {} : { incident_id: event.incidentId }),
    // api.md §5.1, 1.27.0. The phone's local alarm chain looks up the topic's
    // ring timers and critical switch by this name. It is on every alarm
    // push, whatever relay_content says: the none alert body already shows it.
    topic: event.topic,
    server: event.server,
    kind: event.kind,
    // api.md §5.1. The phone re-arms a silenced alarm up to this second and no
    // later. A push with no incident behind it has no window, so it has none.
    ...(event.ringUntil === null ? {} : { ring_until: event.ringUntil }),
  };
}

// api.md §5.1. content-available and nothing else in aps, then the incident,
// the server and the kind. No title, body or ring_until, whatever the topic's
// relay_content: nothing here may ring or show.
function backgroundPayload(event: DeliveryEvent): Record<string, unknown> {
  return {
    aps: { "content-available": 1 },
    ...(event.incidentId === null ? {} : { incident_id: event.incidentId }),
    server: event.server,
    kind: event.kind,
  };
}

function liveActivityPayload(push: LiveActivityPush, now: number): Record<string, unknown> {
  const aps: Record<string, unknown> = {
    timestamp: now,
    event: push.event,
  };
  if (push.event === "start") {
    aps["attributes-type"] = "CritAlarmIncidentAttributes";
    aps.attributes = { incident_id: push.incidentId, topic: push.topic, server: push.server };
  }
  aps["content-state"] = { state: push.state, title: push.title, opened_at: push.openedAt };
  if (push.event === "end") {
    aps["dismissal-date"] = now;
  }
  return { aps };
}
