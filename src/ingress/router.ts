import { Hono } from "hono";
import type { Context } from "hono";
import { DEFAULT_PUBLISH_LIMIT, makeRateLimiter } from "../rate-limit.js";
import { authenticateManagement } from "../v1/auth.js";
import { ownedTopic } from "../v1/topics.js";
import { authenticateTopic } from "./auth.js";
import { MAX_MESSAGE_BYTES, ParseError, parseJsonPublish, parsePublishRequest, rejectDelayHeaders } from "./headers.js";
import { readBytes } from "../body-limit.js";
import { CapError } from "../tier/caps.js";
import { AccountGoneError, PublishService } from "./service.js";
import { TOPIC_NAME } from "../topic-name.js";
import { pollBody, pollSince } from "./poll.js";
import { historyCutoff } from "../retention/window.js";
import type { IngressDependencies } from "./types.js";

type IngressEnv = {
  Bindings: { ALLOWED_ORIGINS: string; PORT?: string };
  Variables: Record<string, never>;
};

function numericError(code: number, http: number, error: string): { code: number; http: number; error: string } {
  return { code, http, error };
}

function publishFailure(c: Context<IngressEnv>, error: unknown): Response {
  if (error instanceof ParseError) {
    if (error.status === 413) return c.json(numericError(41301, 413, error.message), 413);
    return c.json({ error: error.message }, 400);
  }
  if (error instanceof CapError) return c.json({ error: "cap", cap: error.cap }, 429);
  if (error instanceof AccountGoneError) return c.json(numericError(41001, 410, "account is gone"), 410);
  throw error;
}

// POST / runs this before it knows the topic, so before any token is checked.
// The read stops at 4097 bytes (body-limit.ts).
async function jsonValue(request: Request): Promise<unknown> {
  const bytes = await readBytes(request, MAX_MESSAGE_BYTES);
  if (bytes === "too large") throw new ParseError(413, "message too large");
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new ParseError(400, "invalid JSON");
  }
}

export function createIngressRouter(deps: IngressDependencies): Hono<IngressEnv> {
  const router = new Hono<IngressEnv>();
  const service = new PublishService(deps);
  // The bucket POST /v1/topics/{name}/send and POST /v1/test share (api.md
  // §1.8). createApp builds it once and hands it to both routers.
  const publishLimit = deps.publishLimiter ?? makeRateLimiter(deps.publishLimit ?? DEFAULT_PUBLISH_LIMIT, deps.behindProxy ?? false, deps.clock);

  const publish = async (c: Context<IngressEnv, "/:topic">) => {
    const name = c.req.param("topic");
    if (!TOPIC_NAME.test(name)) return c.json(numericError(40001, 400, "invalid topic name"), 400);
    const topic = authenticateTopic(deps.db, c.req.raw, name);
    if (topic === null) return c.json(numericError(40101, 401, "unauthorized"), 401);
    try {
      return c.json(await service.publish(topic, { topic: name, ...await parsePublishRequest(c.req.raw) }));
    } catch (error: unknown) {
      return publishFailure(c, error);
    }
  };

  router.post("/", publishLimit, async (c) => {
    try {
      rejectDelayHeaders(c.req.raw.headers);
      const input = parseJsonPublish(await jsonValue(c.req.raw));
      if (!TOPIC_NAME.test(input.topic)) return c.json(numericError(40001, 400, "invalid topic name"), 400);
      const topic = authenticateTopic(deps.db, c.req.raw, input.topic);
      if (topic === null) return c.json(numericError(40101, 401, "unauthorized"), 401);
      return c.json(await service.publish(topic, input));
    } catch (error: unknown) {
      return publishFailure(c, error);
    }
  });
  router.post("/:topic", publishLimit, publish);
  router.put("/:topic", publishLimit, publish);

  router.get("/:topic/json", (c) => {
    const name = c.req.param("topic");
    if (!TOPIC_NAME.test(name)) return c.json(numericError(40001, 400, "invalid topic name"), 400);
    const account = authenticateManagement(deps.db, c.req.header("authorization"), deps.mode ?? "hosted");
    // A tk_ names the topic and, through it, the account that owns it. A
    // management credential names the account first and the topic second.
    const tokenTopic = account === null ? authenticateTopic(deps.db, c.req.raw, name) : null;
    const topic = account === null ? tokenTopic : ownedTopic(deps.db, account.accountId, name);
    if (topic === undefined) return c.json({ error: "not found" }, 404);
    if (topic === null) return c.json(numericError(40101, 401, "unauthorized"), 401);
    const ownerAccountId = account === null ? tokenTopic!.accountId : account.accountId;
    if (c.req.query("poll") !== "1") return c.json({ error: "streaming not supported" }, 501);

    const since = pollSince(c.req.query("since"), deps.clock.now());
    // api.md §2 and §4.2. On a relay or hosted server the account's retention
    // window bounds every form of since, including all. A self-hosted server
    // adds nothing here and answers with whatever it still holds.
    const cutoff = historyCutoff(deps.db, deps.clock, deps.mode ?? "hosted", ownerAccountId);
    const body = pollBody(deps.db, topic, since, cutoff);
    return c.body(body, 200, { "content-type": "application/x-ndjson" });
  });
  for (const path of ["/:topic/sse", "/:topic/ws", "/:topic/raw"]) {
    router.get(path, (c) => c.json({ error: "streaming not supported" }, 501));
  }
  return router;
}
