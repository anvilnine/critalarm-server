import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRelayRouter } from "../router.js";
import { relayKeyHash, topicHash } from "../hash.js";
import { RelayClient } from "../client.js";
import { Counters } from "../../stats/counters.js";
import { openDatabase } from "../../store/database.js";
import { migrate } from "../../store/migrations.js";
import type { DeliveryEvent } from "../../incident/types.js";
import { ApnsSender } from "../../push/apns.js";
import type { ApnsTransport } from "../../push/apns-transport.js";
import { FcmSender } from "../../push/fcm.js";
import { PushDispatcher } from "../../push/dispatcher.js";

// api.md §4.1 and §5. The relay takes a push of kind p5 and builds the push the
// contract describes for it, on both platforms.

// Every relay key gets the topic check, so the hash is made from a name under
// the key's base_url and every push sends that name.
const remoteHash = topicHash("https://alerts.example.com", "remote");
const apnsKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
const fcmKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { log = vi.spyOn(console, "log").mockImplementation(() => {}); });
afterEach(() => log.mockRestore());

function seed() {
  const db = openDatabase(":memory:");
  migrate(db);
  db.prepare("INSERT INTO accounts (id,tier,created_at) VALUES ('acc_1','hosted',1)").run();
  db.prepare("INSERT INTO devices (id,account_id,device_token_hash,platform,push_token,last_seen) VALUES ('dev_ios','acc_1','h1','ios','ios-token',1)").run();
  db.prepare("INSERT INTO devices (id,account_id,device_token_hash,platform,push_token,last_seen) VALUES ('dev_and','acc_1','h2','android','android-token',1)").run();
  for (const id of ["dev_ios", "dev_and"]) db.prepare("INSERT INTO subscriptions (device_id, topic_hash) VALUES (?,?)").run(id, remoteHash);
  db.prepare("INSERT INTO relay_servers (id,base_url,version,relay_key_hash,created_at,legacy) VALUES ('rly_1','https://alerts.example.com','1',?,1,1)").run(relayKeyHash("rk_test"));
  return db;
}

function pushBody(overrides: Record<string, unknown>) {
  return JSON.stringify({ topic_hash: remoteHash, topic: "remote", incident_id: "inc_remote", message_id: "m_remote", priority: 5, kind: "p5", ring_until: 1_060, ...overrides });
}

// The real APNs and FCM senders behind the real dispatcher, each recording what
// it would put on the wire.
function senders(db: ReturnType<typeof openDatabase>) {
  const apnsBodies: Record<string, unknown>[] = [];
  const transport: ApnsTransport = { send: async (_path, _headers, body) => { apnsBodies.push(JSON.parse(body) as Record<string, unknown>); return { status: 200, headers: {}, body: "" }; }, close: () => {} };
  const apns = new ApnsSender({ teamId: "t", keyId: "k", privateKey: apnsKey, bundleId: "app.critalarm", environment: "production", clock: { now: () => 1_000 }, transport: () => transport });
  const fcmData: Record<string, string>[] = [];
  const fcm = new FcmSender({
    projectId: "p", clientEmail: "p@p.iam.gserviceaccount.com", privateKey: fcmKey, tokenUrl: "https://oauth.example.test/token", clock: { now: () => 1_000 },
    fetch: async (request) => {
      if (request.url === "https://oauth.example.test/token") return Response.json({ access_token: "a", expires_in: 3_600 });
      fcmData.push(((await request.json()) as { message: { data: Record<string, string> } }).message.data);
      return new Response(null, { status: 200 });
    },
  });
  return { dispatcher: new PushDispatcher(db, { apns, fcm, liveActivity: apns }), apnsBodies, fcmData };
}

function send(app: ReturnType<typeof createRelayRouter>, body: string) {
  return app.request("/relay/v1/push", { method: "POST", headers: { Authorization: "Bearer rk_test", "content-type": "application/json" }, body });
}

describe("relay push kind p5", () => {
  it("accepts p5 and dispatches it with the incident and ring window", async () => {
    const db = seed();
    try {
      const events: DeliveryEvent[] = [];
      const app = createRelayRouter(db, async (event) => { events.push(event); }, new Counters(db, { now: () => 1 }));

      expect((await send(app, pushBody({}))).status).toBe(202);

      expect(events.map((event) => ({ kind: event.kind, incidentId: event.incidentId, ringUntil: event.ringUntil, critical: event.critical }))).toEqual([
        { kind: "p5", incidentId: "inc_remote", ringUntil: 1_060, critical: true },
      ]);
    } finally { db.close(); }
  });

  it("accepts p5 for a topic with the switch off and keeps it quiet", async () => {
    const db = seed();
    try {
      const events: DeliveryEvent[] = [];
      const app = createRelayRouter(db, async (event) => { events.push(event); }, new Counters(db, { now: () => 1 }));

      expect((await send(app, pushBody({ incident_id: null, ring_until: null }))).status).toBe(202);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ kind: "p5", incidentId: null, ringUntil: null, critical: false });
    } finally { db.close(); }
  });

  it("still answers 400 to an unknown kind", async () => {
    const db = seed();
    try {
      const app = createRelayRouter(db, async () => {}, new Counters(db, { now: () => 1 }));
      expect((await send(app, pushBody({ kind: "p6" }))).status).toBe(400);
    } finally { db.close(); }
  });

  it("does not count p5 as an alarm", async () => {
    const db = seed();
    try {
      const app = createRelayRouter(db, async () => {}, new Counters(db, { now: () => 1 }));
      expect((await send(app, pushBody({}))).status).toBe(202);
      expect(db.prepare("SELECT COUNT(*) AS n FROM counters WHERE metric IN ('alarms_rung','incidents_opened')").get()).toEqual({ n: 0 });
    } finally { db.close(); }
  });

  it("builds the APNs and FCM pushes the contract describes", async () => {
    const db = seed();
    try {
      const apnsBodies: Record<string, unknown>[] = [];
      const transport: ApnsTransport = { send: async (_path, _headers, body) => { apnsBodies.push(JSON.parse(body) as Record<string, unknown>); return { status: 200, headers: {}, body: "" }; }, close: () => {} };
      const apns = new ApnsSender({ teamId: "t", keyId: "k", privateKey: apnsKey, bundleId: "app.critalarm", environment: "production", clock: { now: () => 1_000 }, transport: () => transport });
      const fcmData: Record<string, string>[] = [];
      const fcm = new FcmSender({
        projectId: "p", clientEmail: "p@p.iam.gserviceaccount.com", privateKey: fcmKey, tokenUrl: "https://oauth.example.test/token", clock: { now: () => 1_000 },
        fetch: async (request) => {
          if (request.url === "https://oauth.example.test/token") return Response.json({ access_token: "a", expires_in: 3_600 });
          fcmData.push(((await request.json()) as { message: { data: Record<string, string> } }).message.data);
          return new Response(null, { status: 200 });
        },
      });
      const dispatcher = new PushDispatcher(db, { apns, fcm });
      const app = createRelayRouter(db, async (event) => dispatcher.dispatch([event]), new Counters(db, { now: () => 1 }));

      await send(app, pushBody({}));
      await send(app, pushBody({ incident_id: null, ring_until: null }));

      const aps = apnsBodies.map((body) => body.aps as Record<string, unknown>);
      // Joined an open incident: the alarm sound and the wake, and the window.
      expect(apnsBodies[0]).toMatchObject({ incident_id: "inc_remote", kind: "p5", ring_until: 1_060 });
      expect(aps[0]).toMatchObject({ sound: "alarm.caf", "content-available": 1, "interruption-level": "time-sensitive" });
      // Switch off: no incident, no window, no sound, no wake.
      expect(apnsBodies[1]).not.toHaveProperty("incident_id");
      expect(apnsBodies[1]).not.toHaveProperty("ring_until");
      expect(apnsBodies[1]).toMatchObject({ kind: "p5" });
      expect(aps[1]).not.toHaveProperty("sound");
      expect(aps[1]).not.toHaveProperty("content-available");

      expect(fcmData[0]).toEqual({ incident_id: "inc_remote", server: "https://alerts.example.com", kind: "p5", priority: "5", ring_until: "1060" });
      expect(fcmData[1]).toEqual({ server: "https://alerts.example.com", kind: "p5", priority: "5" });
    } finally { db.close(); }
  });

  // api.md §5.1 and §5.2. Every relayed push names the server that pushed it:
  // the base_url the relay key was registered for. The phones drop a push whose
  // server has no host, so an empty value means no alarm rings.
  it.each(["open", "repeat", "reopen", "p4", "p5", "ack", "close", "expire"] as const)("puts the registered base_url in server on every %s push, APNs and FCM", async (kind) => {
    const db = seed();
    try {
      // A state kind reaches Android and macOS only, so a Mac is subscribed
      // too, and open starts a Live Activity on the iPhone.
      db.prepare("INSERT INTO devices (id,account_id,device_token_hash,platform,push_token,last_seen) VALUES ('dev_mac','acc_1','h3','macos','mac-token',1)").run();
      db.prepare("INSERT INTO subscriptions (device_id, topic_hash) VALUES ('dev_mac',?)").run(remoteHash);
      db.prepare("INSERT INTO device_tokens (device_id,kind,activity_id,incident_id,token,updated_at) VALUES ('dev_ios','la_start','',NULL,'la-token',1)").run();
      const { dispatcher, apnsBodies, fcmData } = senders(db);
      const app = createRelayRouter(db, async (event) => dispatcher.dispatch([event]), new Counters(db, { now: () => 1 }));

      expect((await send(app, pushBody({ kind, priority: kind === "p4" ? 4 : 5 }))).status).toBe(202);

      const alarms = apnsBodies.filter((body) => !("event" in (body.aps as Record<string, unknown>)));
      const activities = apnsBodies.filter((body) => "event" in (body.aps as Record<string, unknown>));
      expect(alarms.length).toBeGreaterThan(0);
      expect(fcmData.length).toBeGreaterThan(0);
      for (const body of alarms) expect(body.server).toBe("https://alerts.example.com");
      for (const data of fcmData) expect(data.server).toBe("https://alerts.example.com");
      if (kind === "open") {
        expect(activities).toHaveLength(1);
        expect((activities[0]?.aps as { attributes: Record<string, unknown> }).attributes.server).toBe("https://alerts.example.com");
      }
    } finally { db.close(); }
  });

  // A push from a server the relay does not serve directly: the server address
  // in its payload is the one its topic was made under, as it was before relayed
  // pushes carried one.
  it("leaves the server of a hosted alarm push as the topic's own address", async () => {
    const db = seed();
    try {
      const { dispatcher, apnsBodies, fcmData } = senders(db);
      await dispatcher.dispatch([{ kind: "open", topicHash: remoteHash, topic: "remote", incidentId: "inc_h", messageId: "m_h", priority: 5, maxRingS: 60, ringUntil: 1_060, server: "https://relay.critalarm.app", title: "T", body: "B", critical: true, accountId: "acc_1" }]);

      expect(apnsBodies.map((body) => body.server)).toEqual(["https://relay.critalarm.app"]);
      expect(fcmData.map((data) => data.server)).toEqual(["https://relay.critalarm.app"]);
    } finally { db.close(); }
  });

  it("takes a p5 forwarded by a self-hosted server's relay client", async () => {
    const db = seed();
    const clientDb = openDatabase(":memory:");
    migrate(clientDb);
    try {
      const events: DeliveryEvent[] = [];
      // The client sends the topic name, and the relay checks it against the hash.
      const hash = topicHash("https://alerts.example.com", "prod");
      db.prepare("INSERT INTO subscriptions (device_id, topic_hash) VALUES ('dev_ios',?)").run(hash);
      const app = createRelayRouter(db, async (event) => { events.push(event); }, new Counters(db, { now: () => 1 }));
      clientDb.prepare("INSERT INTO relay_client_credentials (relay_url, relay_key, created_at) VALUES ('https://relay.test','rk_test',1)").run();
      const client = new RelayClient({ db: clientDb, relayUrl: "https://relay.test", baseUrl: "https://alerts.example.com", relayContent: "none", fetch: async (request) => app.request(request) });

      await client.forward([{ kind: "p5", topicHash: hash, topic: "prod", incidentId: "inc_remote", messageId: "m_remote", priority: 5, maxRingS: 60, ringUntil: 1_060, server: "https://alerts.example.com", title: "T", body: "B", critical: true }]);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ kind: "p5", incidentId: "inc_remote", ringUntil: 1_060 });
    } finally { db.close(); clientDb.close(); }
  });
});
