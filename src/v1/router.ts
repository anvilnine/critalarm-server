import { MAX_MESSAGE_BYTES, ParseError, parseJsonPublish } from "../ingress/headers.js";
import { Hono } from "hono";
import type Database from "better-sqlite3";
import type { Config } from "../config.js";
import type { IncidentService } from "../incident/service.js";
import type { Clock, IdGenerator } from "../incident/types.js";
import { mountIncidentRoutes } from "./incident-routes.js";
import type { Dispatch } from "../domain-events.js";
import { PublishService } from "../ingress/service.js";
import { publishTopic } from "../ingress/auth.js";
import { requireDevice, type V1Env } from "./auth.js";
import { mountAccountRoutes } from "./account-routes.js";
import { mountCancelAnswerRoute } from "./cancel-answers.js";
import { sessionIdentityResolver, type IdentityResolver } from "../auth/identity.js";
import { providerTokenRevoker, type TokenRevoker } from "../auth/revoke.js";
import { mountTopicRoutes } from "./topic-routes.js";
import { version } from "../version.js";
import { relayHost } from "../relay/host.js";
import { BodyTooLarge, jsonBody } from "../body-limit.js";
import { CapError } from "../tier/caps.js";
import { DEFAULT_PUBLISH_LIMIT, makeRateLimiter, type PublishLimiter } from "../rate-limit.js";
const MAX_SEND_BYTES = 65_536;
type V1Dependencies = {
  db: Database.Database;
  config: Config;
  clock: Clock;
  ids: IdGenerator;
  incidents: IncidentService;
  dispatch: Dispatch;
  identities?: IdentityResolver;
  revoke?: TokenRevoker;
  reconcileAccount?: (accountId: string) => void;
  relayChallenge?: (value: string) => boolean;
  publishLimiter?: PublishLimiter;
};
export function createV1Router(deps: V1Dependencies) {
  const r = new Hono<V1Env>();
  const mode = deps.config.mode ?? "hosted";
  const auth = requireDevice(deps.db, mode);
  const service = new PublishService({ ...deps, mode });
  r.get("/v1/info", (c) =>
    c.json({
      name: "critalarm",
      version,
      base_url: deps.config.baseUrl,
      relay_url: deps.config.relayUrl,
      relay_content: deps.config.relayContent,
      mode,
    }),
  );
  // api.md §3.8. No auth: the relay holds no credential for this server yet.
  // It sits outside the authenticated prefixes. It
  // answers for a selfhosted server only; in relay and hosted mode it is 404.
  // It names the relay it was made for, so a relay that is handed a challenge
  // cannot spend it at another relay.
  r.get("/v1/relay-challenge/:challenge", (c) => {
    const value = c.req.param("challenge");
    const relay = relayHost(deps.config.relayUrl);
    return mode === "selfhosted" && relay !== undefined && deps.relayChallenge?.(value) === true
      ? c.json({ challenge: value, relay })
      : c.json({ error: "not found" }, 404);
  });
  // api.md §1.8. send and test count in the publish window of POST /{topic},
  // by client address, so the limiter runs ahead of the credential check as
  // it does there.
  const publishLimit =
    deps.publishLimiter ?? makeRateLimiter(DEFAULT_PUBLISH_LIMIT, deps.config.behindProxy, deps.clock);
  r.post("/v1/topics/:name/send", publishLimit);
  r.post("/v1/test", publishLimit);
  r.use("/v1/topics*", auth);
  r.use("/v1/incidents*", auth);
  r.use("/v1/test", auth);
  // api.md §3.7. These live in the v1 router, which is mounted in every mode,
  // because selfhosted has to answer 501 rather than the 404 an unmounted
  // router produces.
  mountAccountRoutes(r, auth, {
    db: deps.db,
    clock: deps.clock,
    identities: deps.identities ?? sessionIdentityResolver(deps.db, deps.clock),
    revoke: deps.revoke ?? providerTokenRevoker(deps.db, deps.config.auth, deps.clock),
    mode,
    ...(deps.reconcileAccount === undefined ? {} : { reconcileAccount: deps.reconcileAccount }),
  });
  // api.md §3.9. Mounted in every mode: only `hosted` takes an answer.
  mountCancelAnswerRoute(r, auth, { db: deps.db, clock: deps.clock, mode });
  mountTopicRoutes(r, deps);
  mountIncidentRoutes(r, deps);
  r.post("/v1/topics/:name/send", async (c) => {
    const topic = publishTopic(deps.db, c.get("account").accountId, c.req.param("name"));
    if (topic === undefined) return c.json({ error: "not found" }, 404);
    let body: unknown;
    // A message and a title of 4096 bytes each, where JSON escaping can turn
    // one character into six bytes. Over that is the publish 413.
    try {
      body = await jsonBody(c.req.raw, MAX_SEND_BYTES);
    } catch (error: unknown) {
      if (error instanceof BodyTooLarge) return c.json({ code: 41301, http: 413, error: "message too large" }, 413);
      return c.json({ error: "invalid request" }, 400);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body))
      return c.json({ error: "invalid request" }, 400);
    const fields = body as Record<string, unknown>;
    if (typeof fields.message !== "string") return c.json({ error: "message is required" }, 400);
    if (Buffer.byteLength(fields.message) > MAX_MESSAGE_BYTES)
      return c.json({ code: 41301, http: 413, error: "message too large" }, 413);
    try {
      const input = parseJsonPublish({
        topic: topic.name,
        message: fields.message,
        title: fields.title,
        priority: fields.priority,
        tags: fields.tags,
      });
      const result = await service.publish(topic, input);
      return c.json({ id: result.id, incident_id: result.incident_id ?? null });
    } catch (error: unknown) {
      if (error instanceof ParseError) return c.json({ error: error.message }, error.status);
      if (error instanceof CapError) return c.json({ error: "cap", cap: error.cap }, 429);
      throw error;
    }
  });
  r.post("/v1/test", async (c) => {
    const topic = publishTopic(deps.db, c.get("account").accountId, c.req.query("topic") ?? "");
    if (topic === undefined) return c.json({ error: "not found" }, 404);
    if (!topic.critical) return c.json({ error: "topic is not critical" }, 409);
    const result = await service.publish(topic, {
      topic: topic.name,
      message: "triggered",
      title: "Crit Alarm test",
      priority: 5,
      tags: [],
      markdown: false,
    });
    return c.json({ incident_id: result.incident_id! });
  });
  return r;
}
