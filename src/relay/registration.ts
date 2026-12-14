import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import type Database from "better-sqlite3";
import type { Clock } from "../incident/types.js";
import { bearerSecretMatches } from "../bearer.js";
import { readJson } from "../body-limit.js";
import { relayKeyHash } from "./hash.js";
import { clientIp, clientKey, RATE_LIMITED, RollingLimit, type ProxyTrust } from "../rate-limit.js";
import { parseBaseUrl } from "./base-url.js";
import { confirmChallenge, type ChallengeConfirmer } from "./challenge.js";

const REGISTRATION_RATE = { limit: 5, windowS: 60 };
const REGISTRATION_DAILY_CAP = 20;
// Challenge confirmations running at once. Each one holds a DNS query and a
// connection to a host the caller picked, so the count stays small.
const MAX_CONFIRMATIONS_IN_FLIGHT = 4;
// Confirmations started per window, across all clients.
const GLOBAL_STARTS = { limit: 60, windowS: 60 };

const MAX_REGISTRATION_BYTES = 4096;

export interface RelayRouterOptions {
  // Lets a caller of POST /relay/v1/servers skip the challenge (api.md §4.1).
  registrationSecret?: string;
  registration?: "open" | "closed";
  behindProxy?: ProxyTrust;
  confirmChallenge?: ChallengeConfirmer;
  // The relay's own public host names, from configuration. A challenge answer
  // must name one of them. Never read from the request.
  publicHosts?: readonly string[];
  clock?: Clock;
}

export function mountRegistration(
  router: Hono,
  db: Database.Database,
  clock: Clock,
  options: RelayRouterOptions,
): void {
  const confirm = options.confirmChallenge ?? confirmChallenge;
  const secret =
    options.registrationSecret === undefined || options.registrationSecret === ""
      ? undefined
      : options.registrationSecret;
  const publicHosts = options.publicHosts ?? [];
  let inFlight = 0;

  const clientWindow = new RollingLimit(clock, REGISTRATION_RATE.limit, REGISTRATION_RATE.windowS);
  // Wrong operator secrets, counted per client on their own, so a guess at the
  // secret is limited at any speed and a right guess is not charged.
  const secretWindow = new RollingLimit(clock, REGISTRATION_RATE.limit, REGISTRATION_RATE.windowS);
  // Confirmations started, across all clients.
  const startedWindow = new RollingLimit(clock, GLOBAL_STARTS.limit, GLOBAL_STARTS.windowS);
  const GLOBAL = "all";

  function dayStart(): number {
    return Math.floor(clock.now() / 86_400) * 86_400;
  }

  function dailyAllowed(client: string): boolean {
    const day = dayStart();
    const row = db
      .prepare("SELECT count FROM relay_registration_attempts WHERE client = ? AND day_start = ?")
      .get(client, day) as { count: number } | undefined;
    return (row?.count ?? 0) < REGISTRATION_DAILY_CAP;
  }
  // The daily count lives in SQLite so a restart does not reset it. Only a call
  // that gets through is counted against the day.
  function recordDaily(client: string): void {
    const day = dayStart();
    db.prepare(
      "INSERT INTO relay_registration_attempts(client,day_start,count) VALUES(?,?,1) ON CONFLICT(client,day_start) DO UPDATE SET count=count+1",
    ).run(client, day);
    db.prepare("DELETE FROM relay_registration_attempts WHERE day_start < ?").run(day);
  }

  function issueKey(baseUrl: string, version: string): string {
    const key = `rk_${randomUUID().replaceAll("-", "")}`;
    // One live key per base_url. The old key answers 401 from the next push on.
    db.transaction(() => {
      db.prepare("DELETE FROM relay_servers WHERE base_url = ? AND legacy = 0").run(baseUrl);
      db.prepare(
        "INSERT INTO relay_servers (id, base_url, version, relay_key_hash, created_at, legacy) VALUES (?, ?, ?, ?, ?, 0)",
      ).run(`rly_${crypto.randomUUID()}`, baseUrl, version, relayKeyHash(key), clock.now());
    })();
    return key;
  }

  const logRegistration = (outcome: string, host?: string) =>
    console.log(JSON.stringify({ route: "/relay/v1/servers", outcome, ...(host === undefined ? {} : { host }) }));

  // api.md §4.1. A key is issued to a server that proves it answers at its
  // base_url, or to a caller that holds the operator's secret.
  router.post("/relay/v1/servers", async (c) => {
    const authorization = c.req.header("authorization");
    const hasSecret = secret !== undefined && authorization !== undefined && /^Bearer /.test(authorization);
    if (hasSecret) {
      // A right secret always passes. Only wrong ones are counted, and more
      // than 5 in 60 seconds from one client is 429, so the secret cannot be
      // guessed at any speed and cannot be used to lock the operator out.
      if (!bearerSecretMatches(authorization, secret ?? "")) {
        const guesser = clientKey(clientIp(c, options.behindProxy ?? false));
        if (!secretWindow.allowed(guesser)) {
          logRegistration("rate limited");
          return c.json(RATE_LIMITED, 429);
        }
        secretWindow.record(guesser);
        logRegistration("unauthorized");
        return c.json({ error: "unauthorized" }, 401);
      }
    }
    if (!hasSecret && options.registration === "closed") {
      logRegistration("closed");
      return c.json({ error: "registration closed" }, 403);
    }
    const read = await readJson(c.req.raw, MAX_REGISTRATION_BYTES);
    if (read === "too large") {
      logRegistration("invalid request");
      return c.json({ error: "invalid request" }, 400);
    }
    const body = (read ?? null) as { base_url?: unknown; version?: unknown; challenge?: unknown } | null;
    if (
      body === null ||
      typeof body !== "object" ||
      typeof body.base_url !== "string" ||
      typeof body.version !== "string" ||
      body.base_url === "" ||
      body.version.length > 200
    ) {
      logRegistration("invalid request");
      return c.json({ error: "invalid request" }, 400);
    }
    if (hasSecret) {
      if (body.base_url.length > 200) {
        logRegistration("invalid base_url");
        return c.json({ error: "invalid base_url" }, 400);
      }
      const key = issueKey(body.base_url, body.version);
      logRegistration("issued_with_secret");
      return c.json({ relay_key: key }, 201);
    }
    if (typeof body.challenge !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(body.challenge)) {
      logRegistration("invalid request");
      return c.json({ error: "invalid request" }, 400);
    }
    const parsed = parseBaseUrl(body.base_url);
    if (parsed === undefined) {
      logRegistration("invalid base_url");
      return c.json({ error: "invalid base_url" }, 400);
    }
    // IPv6 clients count by /64, and a typed header cannot grow the key.
    const client = clientKey(clientIp(c, options.behindProxy ?? false));
    if (
      inFlight >= MAX_CONFIRMATIONS_IN_FLIGHT ||
      !startedWindow.allowed(GLOBAL) ||
      !clientWindow.allowed(client) ||
      !dailyAllowed(client)
    ) {
      logRegistration("rate limited", parsed.host);
      return c.json(RATE_LIMITED, 429);
    }
    clientWindow.record(client);
    recordDaily(client);
    startedWindow.record(GLOBAL);
    inFlight += 1;
    let confirmed: boolean;
    try {
      confirmed = await confirm(body.base_url, body.challenge, publicHosts);
    } finally {
      inFlight -= 1;
    }
    if (!confirmed) {
      logRegistration("challenge failed", parsed.host);
      return c.json({ error: "challenge failed" }, 422);
    }
    const key = issueKey(body.base_url, body.version);
    logRegistration("issued", parsed.host);
    return c.json({ relay_key: key }, 201);
  });
}
