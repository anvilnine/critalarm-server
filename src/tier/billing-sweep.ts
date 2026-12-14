import type Database from "better-sqlite3";

// RevenueCat allows 480 customer reads a minute. Four per second leaves
// half the budget for reads outside the sweep and retry queue.
export const DEFAULT_REQUEST_GAP_MS = 250;
export const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1_000;
export const READ_TIMEOUT_MS = 30_000;

export function linkedBillingIds(db: Database.Database, accountId?: string): string[] {
  const rows = accountId === undefined
    ? db.prepare("SELECT app_user_id FROM account_billing_ids ORDER BY app_user_id").all()
    : db.prepare("SELECT app_user_id FROM account_billing_ids WHERE account_id = ? ORDER BY app_user_id").all(accountId);
  return (rows as { app_user_id: string }[]).map((row) => row.app_user_id);
}

export async function readBillingIds(
  appUserIds: readonly string[],
  gapMs: number,
  read: (appUserId: string) => Promise<unknown>,
): Promise<void> {
  for (const [index, appUserId] of appUserIds.entries()) {
    if (index > 0 && gapMs > 0) await new Promise<void>((resolve) => { setTimeout(resolve, gapMs); });
    await read(appUserId);
  }
}
