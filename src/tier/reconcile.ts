import type Database from "better-sqlite3";
import { z } from "zod";
import type { Clock } from "../incident/types.js";
import { applyBillingTier, isHigherTier } from "./account-tier.js";
import { DEFAULT_REQUEST_GAP_MS, linkedBillingIds, readBillingIds, READ_TIMEOUT_MS, SWEEP_INTERVAL_MS } from "./billing-sweep.js";
import type { PackId } from "./packs.js";
import type { Tier } from "./types.js";

// Guard 4 of planning/accounts-plan.md section 8: read entitlements back from
// RevenueCat instead of only listening for webhooks. A webhook that always
// fails and a product nobody has bought look identical from here, because both
// leave zero rows in billing_events. Only asking RevenueCat tells them apart.
//
// The key this uses is scoped to Customers Configuration, read only. The sweep
// reads. It never writes to RevenueCat, and there is no code here that could.

export interface RevenueCatApiConfig {
  secretApiKey: string;
  projectId: string;
  entitlements: Record<string, Tier>;
}

export interface ReconcileDependencies {
  db: Database.Database;
  clock: Clock;
  fetch: typeof globalThis.fetch;
  // Absent when REVENUECAT_SECRET_API_KEY is unset, which is every self-hosted
  // server. Absent means the sweep does nothing at all: no timer, no read, and
  // no log line on every tick about a key that is never going to arrive.
  revenueCatApi?: RevenueCatApiConfig;
  packEntitlements?: Record<string, PackId>;
  requestGapMs?: number;
}

type LiveDependencies = ReconcileDependencies & { revenueCatApi: RevenueCatApiConfig };

export const API_ORIGIN = "https://api.revenuecat.com";

// Enough pages for any customer a person could really hold. The list is one
// entitlement per product tier, so page two is already theoretical.
export const MAX_PAGES = 10;

export const activeEntitlementsSchema = z.object({
  items: z.array(z.object({
    entitlement_id: z.string().min(1),
    // Milliseconds since epoch, null for a lifetime entitlement.
    expires_at: z.number().nullable().optional(),
  }).passthrough()),
  next_page: z.string().nullable().optional(),
}).passthrough();

export type ActiveEntitlement = z.infer<typeof activeEntitlementsSchema>["items"][number];

function report(fields: Record<string, unknown>): void {
  // The same shape and the same place as push_dropped in push/dispatcher.ts:
  // one JSON line on stdout, which is what the deployment collects.
  console.log(JSON.stringify(fields));
}

// Every active entitlement for one billing id, or null when the read did not
// work. Null means "change nothing": a wrong project id, an expired key or a
// RevenueCat outage would otherwise read as "this customer pays for nothing"
// and take away what every paying account has.
async function readActiveEntitlements(deps: LiveDependencies, appUserId: string): Promise<ActiveEntitlement[] | null> {
  const items: ActiveEntitlement[] = [];
  let path = `/v2/projects/${encodeURIComponent(deps.revenueCatApi.projectId)}/customers/${encodeURIComponent(appUserId)}/active_entitlements`;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let response: Response;
    try {
      response = await deps.fetch(`${API_ORIGIN}${path}`, { headers: { Authorization: `Bearer ${deps.revenueCatApi.secretApiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    } catch (error: unknown) {
      report({ event: "reconcile_read_failed", app_user_id: appUserId, reason: "network", detail: String(error) });
      return null;
    }
    if (response.status !== 200) {
      report({ event: "reconcile_read_failed", app_user_id: appUserId, reason: "status", status: response.status });
      return null;
    }
    const parsed = activeEntitlementsSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      report({ event: "reconcile_read_failed", app_user_id: appUserId, reason: "body" });
      return null;
    }
    items.push(...parsed.data.items);
    if (parsed.data.next_page === undefined || parsed.data.next_page === null || parsed.data.next_page === "") return items;
    path = parsed.data.next_page;
  }
  report({ event: "reconcile_read_failed", app_user_id: appUserId, reason: "too many pages" });
  return null;
}

// What this billing id actually pays for, or null when the answer cannot be
// trusted enough to write it down.
function entitledTier(deps: LiveDependencies, appUserId: string, items: ActiveEntitlement[]): Tier | null {
  const nowMs = deps.clock.now() * 1_000;
  const { entitlements } = deps.revenueCatApi;
  const { packEntitlements = {} } = deps;
  let best: Tier = "free";
  let listed: Tier = "free";
  let hasPack = false;
  let unknown: string | null = null;
  let expiredUnknown: string | null = null;
  for (const item of items) {
    const id = item.entitlement_id;
    const tier = Object.hasOwn(entitlements, id) ? entitlements[id] : undefined;
    const expired = item.expires_at !== undefined && item.expires_at !== null && item.expires_at <= nowMs;
    if (tier !== undefined) {
      if (isHigherTier(tier, listed)) listed = tier;
      if (!expired && isHigherTier(tier, best)) best = tier;
    } else if (Object.hasOwn(packEntitlements, id)) {
      if (!expired) hasPack = true;
    } else if (expired) {
      expiredUnknown = id;
    } else {
      unknown = id;
    }
  }
  // A listed entitlement past its expiry may be in grace. Recognizing a
  // pack must not turn a previously skipped read into a downgrade.
  if (hasPack) unknown ??= expiredUnknown;
  if (unknown !== null) {
    // An entitlement the map does not name might be the one paying for this
    // account. Say so and change nothing, rather than downgrade on a map that
    // someone forgot to update.
    report({ event: "reconcile_unknown_entitlement", app_user_id: appUserId, entitlement_id: unknown });
    return null;
  }
  if (hasPack && isHigherTier(listed, best)) return null;
  return best;
}

type ReconcileRead = { app_user_id: string; account_id: string; read_seq: number };

function applyTier(deps: LiveDependencies, read: ReconcileRead, tier: Tier): void {
  const appUserId = read.app_user_id;
  deps.db.transaction(() => {
    // A newer read supersedes this one as soon as it starts, even if it fails.
    // A webhook can advance applied_seq and a merge can move the id.
    // Advance the fence even when the confirmed tier stays the same.
    const link = deps.db.prepare(`
      UPDATE account_billing_ids SET applied_seq = @read_seq
      WHERE app_user_id = @app_user_id AND account_id = @account_id
        AND applied_seq < @read_seq AND read_seq = @read_seq
      RETURNING account_id, entitled_tier
    `).get(read) as { account_id: string; entitled_tier: Tier } | undefined;
    if (link === undefined) return;
    const at = deps.clock.now();
    if (link.entitled_tier !== tier) {
      // The point of the whole sweep. A disagreement here means the webhook
      // path lost an event, so a person is told rather than only the column
      // being fixed behind their back.
      report({ event: "tier_drift", source: "reconcile", app_user_id: appUserId, account_id: link.account_id, stored_tier: link.entitled_tier, revenuecat_tier: tier });
      deps.db.prepare("UPDATE account_billing_ids SET entitled_tier = ? WHERE app_user_id = ?").run(tier, appUserId);
    }
    const current = deps.db.prepare("SELECT tier FROM accounts WHERE id = ?").get(link.account_id) as { tier: Tier } | undefined;
    if (current === undefined) return;
    applyBillingTier(deps.db, {
      accountId: link.account_id, current: current.tier, rowBefore: link.entitled_tier, rowAfter: tier,
      reason: `revenuecat reconcile for ${appUserId}`, eventId: null, changedAt: at,
    });
  })();
}

export async function reconcileBillingId(deps: LiveDependencies, appUserId: string): Promise<void> {
  const read = deps.db.prepare(`
    UPDATE account_billing_ids SET read_seq = read_seq + 1
    WHERE app_user_id = ? RETURNING app_user_id, account_id, read_seq
  `).get(appUserId) as ReconcileRead | undefined;
  if (read === undefined) return;
  const items = await readActiveEntitlements(deps, appUserId);
  if (items === null) return;
  const tier = entitledTier(deps, appUserId, items);
  if (tier === null) return;
  applyTier(deps, read, tier);
}

function reconcileEach(deps: LiveDependencies, appUserIds: string[]): Promise<void> {
  const gap = deps.requestGapMs ?? DEFAULT_REQUEST_GAP_MS;
  return readBillingIds(appUserIds, gap, (appUserId) => reconcileBillingId(deps, appUserId));
}

// Every billing id we know about. account_billing_ids is the list of ids worth
// asking about: an account with no row there has never bought anything.
export async function reconcileAll(deps: ReconcileDependencies): Promise<void> {
  if (deps.revenueCatApi === undefined) return;
  const ids = linkedBillingIds(deps.db);
  await reconcileEach({ ...deps, revenueCatApi: deps.revenueCatApi }, ids);
}

// Every billing id one account holds. Called after a merge, because the
// surviving account now holds ids it did not have a moment ago.
export async function reconcileAccount(deps: ReconcileDependencies, accountId: string): Promise<void> {
  if (deps.revenueCatApi === undefined) return;
  const ids = linkedBillingIds(deps.db, accountId);
  await reconcileEach({ ...deps, revenueCatApi: deps.revenueCatApi }, ids);
}

export function startReconcileSweep(deps: ReconcileDependencies, intervalMs = SWEEP_INTERVAL_MS): () => void {
  // Dormant, and dormant means silent. No key means no RevenueCat, which is
  // every self-hosted server, and those must not carry a timer or a warning
  // about something they will never be configured for.
  if (deps.revenueCatApi === undefined) return () => {};
  const run = () => {
    void reconcileAll(deps).catch((error: unknown) => { console.error("revenuecat reconcile failed", error); });
  };
  run();
  const timer = setInterval(run, intervalMs);
  return () => clearInterval(timer);
}
