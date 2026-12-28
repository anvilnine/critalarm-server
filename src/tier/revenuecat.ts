import { z } from "zod";
import { applyBillingTier } from "./account-tier.js";
import type { Tier, TierDependencies } from "./types.js";

const eventSchema = z.object({
  event: z.object({
    // RevenueCat's own event id and timestamp (api.md §4.3: the body is
    // RevenueCat's webhook event). They are the dedup key and the ordering key.
    id: z.string().min(1).optional(),
    event_timestamp_ms: z.number().optional(),
    app_user_id: z.string().min(1),
    type: z.string().min(1),
    entitlement_id: z.string().min(1).nullable().optional(),
    entitlement_ids: z.array(z.string().min(1)).nullable().optional(),
    expiration_at_ms: z.number().nullable().optional(),
  }).passthrough(),
}).passthrough();

export type RevenueCatEvent = z.infer<typeof eventSchema>;

export function parseRevenueCatEvent(value: unknown): RevenueCatEvent {
  return eventSchema.parse(value);
}

// A billing issue with a future expiry does not end the tier. An expiry
// names only packs if every id maps to a pack and none maps to a tier.
function entitledTier(deps: TierDependencies, event: RevenueCatEvent["event"]): Tier | null {
  const configured = deps.revenueCat?.entitlements ?? {};
  const entitlements = [event.entitlement_id, ...event.entitlement_ids ?? []];
  const expired = event.expiration_at_ms !== undefined && event.expiration_at_ms !== null && event.expiration_at_ms <= deps.clock.now() * 1_000;
  if (event.type === "EXPIRATION" || expired) {
    const packs = deps.packEntitlements ?? {};
    const ids = entitlements.filter((id) => id !== undefined && id !== null);
    if (ids.length > 0 && ids.every((id) => Object.hasOwn(packs, id) && !Object.hasOwn(configured, id))) return null;
    return "free";
  }
  for (const entitlement of entitlements) {
    if (entitlement !== undefined && entitlement !== null && configured[entitlement] !== undefined) return configured[entitlement];
  }
  return null;
}

// A merged account keeps its row and points at the winner, so an id that was
// linked before the merge still lands on the account that owns the devices now.
// The chain is kept one hop by the merge itself; the bound is here so a cycle
// written by hand cannot spin forever.
export function followMerge(deps: Pick<TierDependencies, "db">, accountId: string): string | null {
  let current = accountId;
  for (let hop = 0; hop < 8; hop += 1) {
    const row = deps.db.prepare("SELECT id, merged_into FROM accounts WHERE id = ?").get(current) as { id: string; merged_into: string | null } | undefined;
    if (row === undefined) return null;
    if (row.merged_into === null) return row.id;
    current = row.merged_into;
  }
  return null;
}

// account_billing_ids first. Falling back to accounts.id keeps api.md §4.3
// working ("app_user_id is the account_id", set on the SDK right after
// registration): the first event for an id is what links it, so a subscriber
// who bought before this table existed still resolves.
export function resolveAccount(deps: Pick<TierDependencies, "db">, appUserId: string): string | null {
  const linked = deps.db.prepare("SELECT account_id FROM account_billing_ids WHERE app_user_id = ?").get(appUserId) as { account_id: string } | undefined;
  if (linked !== undefined) return followMerge(deps, linked.account_id);
  const account = deps.db.prepare("SELECT id FROM accounts WHERE id = ?").get(appUserId) as { id: string } | undefined;
  if (account === undefined) return null;
  return followMerge(deps, account.id);
}

export function applyRevenueCatEvent(deps: TierDependencies, event: RevenueCatEvent): void {
  const body = event.event;
  const receivedAt = deps.clock.now();
  const eventAt = body.event_timestamp_ms === undefined ? receivedAt : Math.floor(body.event_timestamp_ms / 1_000);
  // RevenueCat sends an id on every event. When one arrives without it there is
  // nothing to deduplicate on, so the id is rebuilt from the parts that make the
  // event what it is and an identical repeat still lands once.
  const eventId = body.id ?? `rc:${body.app_user_id}:${body.type}:${eventAt}`;

  deps.db.transaction(() => {
    if (deps.db.prepare("SELECT 1 FROM billing_events WHERE event_id = ?").get(eventId) !== undefined) return;

    const accountId = resolveAccount(deps, body.app_user_id);
    const tier = entitledTier(deps, body);
    const link = deps.db.prepare("SELECT last_event_at, entitled_tier FROM account_billing_ids WHERE app_user_id = ?").get(body.app_user_id) as { last_event_at: number | null; entitled_tier: Tier } | undefined;
    // Ordering is per billing id, not per account: one account can hold several
    // subscriptions and they expire independently.
    const stale = link !== undefined && link.last_event_at !== null && eventAt < link.last_event_at;
    const applied = accountId !== null && tier !== null && !stale;

    deps.db
      .prepare("INSERT INTO billing_events (event_id, app_user_id, account_id, type, event_at, applied, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(eventId, body.app_user_id, accountId, body.type, eventAt, applied ? 1 : 0, receivedAt);
    if (!applied || accountId === null || tier === null) return;

    // account_id is written on the update too. The only way it can move is when
    // resolveAccount followed a tombstone, so a late event for a merged account
    // repoints its billing id at the account that absorbed it.
    // An accepted event supersedes every read already in flight. A renewal
    // can keep the same tier and timestamp as the previous event.
    deps.db
      .prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES (?, ?, ?, ?, ?) ON CONFLICT(app_user_id) DO UPDATE SET account_id = excluded.account_id, last_event_at = excluded.last_event_at, entitled_tier = excluded.entitled_tier, applied_seq = read_seq")
      .run(body.app_user_id, accountId, receivedAt, eventAt, tier);

    const current = deps.db.prepare("SELECT tier FROM accounts WHERE id = ?").get(accountId) as { tier: Tier };
    // An id with no row until this event paid for nothing before it.
    applyBillingTier(deps.db, {
      accountId, current: current.tier, rowBefore: link?.entitled_tier ?? "free", rowAfter: tier,
      reason: `revenuecat ${body.type} for ${body.app_user_id}`, eventId, changedAt: receivedAt,
    });
  })();
}
