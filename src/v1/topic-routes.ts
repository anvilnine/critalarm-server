import type Database from "better-sqlite3";
import type { Hono } from "hono";
import { BodyTooLarge, jsonBody } from "../body-limit.js";
import type { Config } from "../config.js";
import type { Clock } from "../incident/types.js";
import type { V1Env } from "./auth.js";
import {
  addToken,
  createTopic,
  deleteToken,
  deleteTopic,
  listTokens,
  listTopics,
  patchTopic,
  renameToken,
  topicView,
} from "./topics.js";

type TopicDeps = { db: Database.Database; config: Config; clock: Clock };

function fields(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

export function mountTopicRoutes(r: Hono<V1Env>, { db, config, clock }: TopicDeps): void {
  r.get("/v1/topics", (c) => c.json(listTopics(db, config, c.get("account").accountId)));
  r.post("/v1/topics", async (c) => {
    let body: unknown;
    try {
      body = await jsonBody(c.req.raw);
    } catch {
      return c.json({ error: "invalid request" }, 400);
    }
    const input = fields(body);
    const topic = createTopic(
      db,
      config,
      clock,
      c.get("account").accountId,
      typeof input?.name === "string" ? input.name : "",
      input?.critical === true,
      input?.token_name,
    );
    if (topic === "duplicate") return c.json({ code: 40901, http: 409, error: "topic already exists" }, 409);
    if (topic === "cap") return c.json({ error: "cap", cap: "critical_topics" }, 429);
    return topic === null ? c.json({ error: "invalid request" }, 400) : c.json(topic, 201);
  });
  r.get("/v1/topics/:name/tokens", (c) => {
    const tokens = listTokens(db, c.get("account").accountId, c.req.param("name"));
    return tokens === undefined ? c.json({ error: "not found" }, 404) : c.json(tokens);
  });
  // The body is optional here, so an absent or unreadable one is read as "no
  // name given" rather than a 400.
  r.post("/v1/topics/:name/tokens", async (c) => {
    let body: unknown;
    try {
      body = await jsonBody(c.req.raw);
    } catch (error) {
      if (error instanceof BodyTooLarge) return c.json({ error: "invalid request" }, 400);
      body = undefined;
    }
    const token = addToken(db, clock, c.get("account").accountId, c.req.param("name"), fields(body)?.name);
    return token === undefined ? c.json({ error: "not found" }, 404) : c.json(token, 201);
  });
  r.patch("/v1/topics/:name/tokens/:tokenId", async (c) => {
    let body: unknown;
    try {
      body = await jsonBody(c.req.raw);
    } catch {
      return c.json({ error: "invalid request" }, 400);
    }
    const name = fields(body)?.name;
    if (typeof name !== "string" || name.trim() === "") return c.json({ error: "invalid request" }, 400);
    const token = renameToken(db, c.get("account").accountId, c.req.param("name"), c.req.param("tokenId"), name);
    return token === undefined ? c.json({ error: "not found" }, 404) : c.json(token);
  });
  r.delete("/v1/topics/:name/tokens/:tokenId", (c) => {
    const result = deleteToken(db, c.get("account").accountId, c.req.param("name"), c.req.param("tokenId"));
    return result === "deleted"
      ? c.body(null, 204)
      : result === "final"
        ? c.json({ error: "topic must retain a token" }, 409)
        : c.json({ error: "not found" }, 404);
  });
  r.patch("/v1/topics/:name", async (c) => {
    let body: unknown;
    try {
      body = await jsonBody(c.req.raw);
    } catch {
      return c.json({ error: "invalid request" }, 400);
    }
    const input = fields(body);
    if (!input) return c.json({ error: "not found" }, 404);
    const topic = patchTopic(db, config, c.get("account").accountId, c.req.param("name"), input);
    if (topic === "cap") return c.json({ error: "cap", cap: "critical_topics" }, 429);
    return topic === undefined ? c.json({ error: "not found" }, 404) : c.json(topicView(topic, config));
  });
  r.delete("/v1/topics/:name", (c) =>
    deleteTopic(db, c.get("account").accountId, c.req.param("name"))
      ? c.body(null, 204)
      : c.json({ error: "not found" }, 404),
  );
}
