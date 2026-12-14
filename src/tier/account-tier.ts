import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { Clock } from "../incident/types.js";
import type { Tier } from "./types.js";

const RANK: Record<Tier, number> = { free: 0, relay: 1, hosted: 2 };

export function isHigherTier(tier: Tier, than: Tier): boolean {
  return RANK[tier] > RANK[than];
}

// A merged account can hold several subscriptions. One lapsing must never
// take the others down with it.
export function highestEntitledTier(db: Database.Database, accountId: string): Tier {
  const rows = db.prepare("SELECT entitled_tier FROM account_billing_ids WHERE account_id = ?").all(accountId) as { entitled_tier: Tier }[];
  return rows.reduce<Tier>((best, row) => (isHigherTier(row.entitled_tier, best) ? row.entitled_tier : best), "free");
}

type TierChange = {
  accountId: string;
  from: Tier;
  to: Tier;
  reason: string;
  eventId: string | null;
  // A merge takes its timestamp at the write. Store reads and events already have one.
  changedAt: number | Clock;
};

// Called inside the transaction that changed the billing rows or merged accounts.
export function writeTierChange(db: Database.Database, change: TierChange): void {
  const { accountId, from, to, reason, eventId, changedAt } = change;
  if (from === to) return;
  db.prepare("UPDATE accounts SET tier = ? WHERE id = ?").run(to, accountId);
  db.prepare("INSERT INTO tier_changes (id, account_id, from_tier, to_tier, reason, event_id, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(`tch_${randomUUID()}`, accountId, from, to, reason, eventId, typeof changedAt === "number" ? changedAt : changedAt.now());
}

// Raise the tier if a billing id now pays for more. Lower it only when the
// changed row used to pay for the current tier. A manual grant or a tier
// retained after a merge can be higher than every billing row.
export function applyBillingTier(db: Database.Database, change: {
  accountId: string;
  current: Tier;
  rowBefore: Tier;
  rowAfter: Tier;
  reason: string;
  eventId: string | null;
  changedAt: number;
}): void {
  const { accountId, current, rowBefore, rowAfter, reason, eventId, changedAt } = change;
  const highest = highestEntitledTier(db, accountId);
  const wasSource = isHigherTier(rowBefore, rowAfter) && !isHigherTier(current, rowBefore);
  const next = isHigherTier(highest, current) || wasSource ? highest : current;
  writeTierChange(db, { accountId, from: current, to: next, reason, eventId, changedAt });
}
