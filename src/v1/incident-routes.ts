import type Database from "better-sqlite3";
import type { Context, Hono } from "hono";
import type { Config } from "../config.js";
import type { Dispatch } from "../domain-events.js";
import {
  DEFAULT_INCIDENT_LIMIT, IncidentConflictError, IncidentNotFoundError,
  type IncidentService, MAX_INCIDENT_LIMIT,
} from "../incident/service.js";
import { incidentStates, type Clock, type IncidentWithMessages } from "../incident/types.js";
import { ntfyMessage } from "../ingress/message.js";
import { historyCutoff } from "../retention/window.js";
import type { V1Env } from "./auth.js";

type IncidentDeps = {
  db: Database.Database;
  config: Config;
  clock: Clock;
  incidents: IncidentService;
  dispatch: Dispatch;
};

function incidentView(incident: IncidentWithMessages) {
  return {
    id: incident.id,
    topic: incident.topic,
    state: incident.state,
    opened_at: incident.openedAt,
    acked_at: incident.ackedAt,
    closed_at: incident.closedAt,
    last_message_at: incident.lastMessageAt,
    updated_at: incident.updatedAt,
    messages: incident.messages.map((message) => ntfyMessage(incident.topic, message)),
  };
}

function incidentFailure(c: Context<V1Env>, error: unknown): Response {
  if (error instanceof IncidentConflictError) return c.json({ error: "incident state conflict" }, 409);
  if (error instanceof IncidentNotFoundError) return c.json({ error: "not found" }, 404);
  throw error;
}

export function mountIncidentRoutes(r: Hono<V1Env>, deps: IncidentDeps): void {
  r.get("/v1/incidents", (c) => {
    const limit = c.req.query("limit");
    const requestedState = c.req.query("state");
    const state = incidentStates.find((value) => value === requestedState);
    const since = c.req.query("since");
    if (limit !== undefined && (!/^\d+$/.test(limit) || Number(limit) < 1)) return c.json({ error: "invalid request" }, 400);
    if (requestedState !== undefined && state === undefined) return c.json({ error: "invalid request" }, 400);
    // api.md §3.2. Only a whole number of seconds. No message id, no duration
    // and no "all": those belong to the poll route, not here.
    if (since !== undefined && !/^\d+$/.test(since)) return c.json({ error: "invalid request" }, 400);

    const accountId = c.get("account").accountId;
    const cutoff = historyCutoff(deps.db, deps.clock, deps.config.mode ?? "hosted", accountId);
    const incidents = deps.incidents.list(accountId, {
      limit: limit === undefined ? DEFAULT_INCIDENT_LIMIT : Math.min(Number(limit), MAX_INCIDENT_LIMIT),
      state,
      topic: c.req.query("topic"),
      ...(since === undefined ? {} : { since: Number(since) }),
      ...(cutoff === undefined ? {} : { openedAfter: cutoff }),
    });
    return c.json(incidents.map(incidentView));
  });

  r.get("/v1/incidents/:id", (c) => {
    const incident = deps.incidents.get(c.get("account").accountId, c.req.param("id"));
    return incident === null ? c.json({ error: "not found" }, 404) : c.json(incidentView(incident));
  });

  r.post("/v1/incidents/:id/ack", async (c) => {
    try {
      const accountId = c.get("account").accountId;
      const { incident, events } = deps.incidents.acknowledge(accountId, c.req.param("id"));
      const timer = deps.db.prepare("SELECT fire_at FROM timers WHERE incident_id=? AND kind='desk'")
        .get(incident.id) as { fire_at: number };
      await deps.dispatch(events);
      const current = deps.incidents.get(accountId, incident.id)!;
      return c.json({ ...incidentView(current), desk_timer_fires_at: timer.fire_at });
    } catch (error) {
      return incidentFailure(c, error);
    }
  });

  r.post("/v1/incidents/:id/close", async (c) => {
    try {
      const accountId = c.get("account").accountId;
      const { incident, events } = deps.incidents.close(accountId, c.req.param("id"));
      await deps.dispatch(events);
      return c.json(incidentView(deps.incidents.get(accountId, incident.id)!));
    } catch (error) {
      return incidentFailure(c, error);
    }
  });
}
