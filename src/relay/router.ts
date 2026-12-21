import { chargeP4 } from "../tier/p4-usage.js";
import { Hono } from "hono";
import type Database from "better-sqlite3";
import { mountRegistration, type RelayRouterOptions } from "./registration.js";
import { TOPIC_NAME } from "../topic-name.js";
import type { RelayPayload } from "./types.js";
import { deliveryKinds, type Clock, type DeliveryEvent } from "../incident/types.js";
import type { DispatchResult } from "../domain-events.js";
import type { Counters } from "../stats/counters.js";
import { relayKeyHash, topicHash } from "./hash.js";
import { readJson } from "../body-limit.js";

// A p5 with no incident is a priority-5 message on a topic whose switch is off.
// It is a plain notification and never rings, and it counts against
// caps.p4_daily like a p4.
function isHeadsUp(body: RelayPayload): boolean {
  return body.kind === "p5" && !body.incident_id;
}

// Every other kind keeps the rule the relay always had.
function isCritical(body: RelayPayload): boolean {
  if (isHeadsUp(body)) return false;
  return body.priority === 5;
}

// JSON escaping can expand each character of the title and body to six bytes.
const MAX_PUSH_BYTES = 65_536;

export function createRelayRouter(
  db: Database.Database,
  dispatch: (event: DeliveryEvent) => Promise<DispatchResult | void>,
  counters: Counters,
  options: RelayRouterOptions = {},
): Hono {
  const router = new Hono();
  const clock: Clock = options.clock ?? { now: () => Math.floor(Date.now() / 1000) };
  mountRegistration(router, db, clock, options);

  router.post("/relay/v1/push", async (c) => {
    const auth = c.req.header("authorization") ?? "";
    const key = /^Bearer (rk_[A-Za-z0-9_-]+)$/.exec(auth)?.[1];
    const keyHash = key === undefined ? undefined : relayKeyHash(key);
    const server =
      keyHash === undefined
        ? undefined
        : (db.prepare("SELECT base_url FROM relay_servers WHERE relay_key_hash = ?").get(keyHash) as
            { base_url: string } | undefined);
    if (keyHash === undefined || server === undefined) return c.json({ error: "unauthorized" }, 401);
    const read = await readJson(c.req.raw, MAX_PUSH_BYTES);
    const body = (read === "too large" || read === undefined ? null : read) as RelayPayload | null;
    if (
      body === null ||
      typeof body !== "object" ||
      !/^[0-9a-f]{64}$/.test(body.topic_hash) ||
      !deliveryKinds.includes(body.kind)
    )
      return c.json({ error: "invalid request" }, 400);
    // api.md §4.1. A key pushes only topics of the server it was registered
    // for. The topic name is used for this check alone: it is not stored,
    // logged or put on the event. Every key gets the check, including one
    // issued before 1.20.0 (legacy = 1): such a key that left out `topic`
    // could ring subscribers of any hash, another server's included.
    if (typeof body.topic !== "string" || !TOPIC_NAME.test(body.topic))
      return c.json({ error: "invalid request" }, 400);
    if (topicHash(server.base_url, body.topic) !== body.topic_hash) return c.json({ error: "topic mismatch" }, 403);
    // The accounts this push is for. The pushing server's message_id has no row
    // here (api.md §4.1), so the relay establishes the owning accounts itself
    // and names one on every dispatch; the dispatcher never guesses. A hash this
    // relay already serves a topic for is not a remote topic: base_url is
    // server-wide, so a stranger can compute a hosted account's topic_hash from
    // the topic name, and a push for it is dropped rather than rung.
    const subscribed = db
      .prepare(
        "SELECT DISTINCT d.account_id FROM subscriptions s JOIN devices d ON d.id = s.device_id WHERE s.topic_hash = ? AND NOT EXISTS (SELECT 1 FROM topics t WHERE t.account_id = d.account_id AND t.topic_hash = s.topic_hash)",
      )
      .all(body.topic_hash) as { account_id: string }[];
    // api.md §4.2. A heads-up is a p4, or a p5 with no incident_id. It goes
    // only to the accounts still under caps.p4_daily, and each of those is
    // charged one. An account at its cap gets nothing, even when another
    // account on the same hash is under it. Only when every subscribed account
    // is at its cap is the push refused. An alarm is never counted.
    const headsUp = body.kind === "p4" || isHeadsUp(body);
    const accounts = headsUp ? subscribed.filter((account) => chargeP4(db, clock, account.account_id)) : subscribed;
    if (headsUp && subscribed.length > 0 && accounts.length === 0)
      return c.json({ error: "cap", cap: "p4_daily" }, 429);
    const event: DeliveryEvent = {
      kind: body.kind,
      topicHash: body.topic_hash,
      topic: "",
      incidentId: body.incident_id,
      messageId: body.message_id,
      priority: body.priority,
      maxRingS: 1800,
      ringUntil: body.ring_until ?? null,
      // api.md §5.1 and §5.2. The pushing server's address, as registered for
      // this key. Never taken from the body. The phones drop a push whose
      // server has no host.
      server: server.base_url,
      title: body.title ?? "Crit Alarm",
      body: body.body ?? "Critical alert",
      critical: isCritical(body),
    };
    let delivered = 0;
    for (const account of accounts) {
      const result = await dispatch({ ...event, accountId: account.account_id });
      delivered += result?.delivered ?? 0;
    }
    // api.md §4.4. Counted here because this is the only place the pushing
    // server's relay key is known. One push is one event however many accounts
    // subscribe to the hash.
    counters.countEvents(keyHash, [event]);
    counters.add(keyHash, "pushes_delivered", delivered);
    console.log(
      JSON.stringify({
        route: "/relay/v1/push",
        topic_hash: body.topic_hash,
        kind: body.kind,
        accounts: accounts.length,
      }),
    );
    return c.body(null, 202);
  });
  return router;
}
