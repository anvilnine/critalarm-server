import Database from "better-sqlite3";
import type { ServerMode } from "../config.js";

// api.md §4.4, "Counting what the server holds". What `critalarm counts` prints:
// one `<name> <count>` line per number, in a fixed order, or one JSON object.
// Only counts leave this file. No account id, device id, topic name, token,
// email or message text is ever selected into a result.

export const countsUsage = "usage: critalarm counts [--json]";

// The title the server gives its own test alarm (POST /v1/test).
const testTitle = "Crit Alarm test";

type Row = [name: string, count: number];

// The command must not write or migrate, so it opens its own handle.
export function openReadOnly(path: string): Database.Database {
  return new Database(path, { readonly: true, fileMustExist: true });
}

// Nothing, or `--json` and nothing after it. Anything else is a usage error.
export function parseCountsArgs(rest: string[]): { json: boolean } | undefined {
  if (rest.length === 0) return { json: false };
  if (rest.length === 1 && rest[0] === "--json") return { json: true };
  return undefined;
}

export function reportCounts(db: Database.Database, mode: ServerMode, json: boolean, nowSeconds: number): string {
  const rows = collectCounts(db, mode, nowSeconds);
  if (json) return JSON.stringify(Object.fromEntries(rows), null, 2);
  return rows.map(([name, count]) => `${name} ${count}`).join("\n");
}

export function collectCounts(db: Database.Database, mode: ServerMode, nowSeconds: number): Row[] {
  const rows: Row[] = [];
  if (mode !== "selfhosted") rows.push(...accountCounts(db, nowSeconds));
  if (tableExists(db, "heartbeats")) rows.push(["topics.with_heartbeat", scalar(db, "SELECT COUNT(*) FROM heartbeats")]);
  if (mode !== "selfhosted" && tableExists(db, "device_watches")) {
    rows.push(["devices.watching", scalar(db, "SELECT COUNT(*) FROM device_watches")]);
  }
  return rows;
}

function accountCounts(db: Database.Database, now: number): Row[] {
  const rows: Row[] = [];
  // A merged account is a tombstone that points at the account that won, so it
  // is not counted as a person anywhere.
  const live = "SELECT id FROM accounts WHERE merged_into IS NULL";

  const tiers = grouped(db, "SELECT tier AS k, COUNT(*) AS n FROM accounts WHERE merged_into IS NULL GROUP BY tier");
  for (const tier of ["free", "relay", "hosted"]) rows.push([`accounts.by_tier.${tier}`, tiers.get(tier) ?? 0]);

  const months = grouped(
    db,
    `SELECT strftime('%Y-%m', created_at, 'unixepoch') AS k, COUNT(*) AS n FROM accounts WHERE merged_into IS NULL GROUP BY k ORDER BY k`,
  );
  for (const [month, count] of months) rows.push([`accounts.created.${month}`, count]);

  const platforms = grouped(db, "SELECT platform AS k, COUNT(*) AS n FROM devices GROUP BY platform");
  for (const platform of ["ios", "android", "macos"]) rows.push([`devices.by_platform.${platform}`, platforms.get(platform) ?? 0]);

  for (const days of [7, 30]) {
    rows.push([
      `accounts.device_seen_${days}d`,
      scalar(db, `SELECT COUNT(DISTINCT account_id) FROM devices WHERE account_id IN (${live}) AND last_seen >= ?`, now - days * 86400),
    ]);
  }

  rows.push(...buckets(db, "accounts.topics", `SELECT (SELECT COUNT(*) FROM topics WHERE account_id = a.id) AS n FROM accounts a WHERE a.merged_into IS NULL`));
  rows.push(
    ...buckets(
      db,
      "accounts.critical_topics",
      `SELECT (SELECT COUNT(*) FROM topics WHERE account_id = a.id AND critical = 1) AS n FROM accounts a WHERE a.merged_into IS NULL`,
    ),
  );

  const fromMessages = `FROM messages m JOIN topics t ON t.id = m.topic_id WHERE t.account_id IN (${live})`;
  rows.push(["accounts.with_message", scalar(db, `SELECT COUNT(DISTINCT t.account_id) ${fromMessages} AND m.title <> ?`, testTitle)]);
  rows.push([
    "accounts.only_test_messages",
    scalar(
      db,
      `SELECT COUNT(*) FROM (SELECT t.account_id ${fromMessages} GROUP BY t.account_id HAVING SUM(m.title <> ?) = 0)`,
      testTitle,
    ),
  ]);

  const fromIncidents = `FROM incidents i JOIN topics t ON t.id = i.topic_id WHERE t.account_id IN (${live})`;
  rows.push(["accounts.with_incident", scalar(db, `SELECT COUNT(DISTINCT t.account_id) ${fromIncidents}`)]);
  rows.push(["accounts.with_acked_incident", scalar(db, `SELECT COUNT(DISTINCT t.account_id) ${fromIncidents} AND i.acked_at IS NOT NULL`)]);

  rows.push(["accounts.with_identity", scalar(db, `SELECT COUNT(DISTINCT account_id) FROM account_identities WHERE account_id IN (${live})`)]);

  const peaks = db
    .prepare(`SELECT MAX(count) AS peak FROM relay_p4_usage WHERE account_id IN (${live}) GROUP BY account_id`)
    .all() as { peak: number }[];
  const bands: [string, number, number][] = [["1_4", 1, 4], ["5_24", 5, 24], ["25_49", 25, 49], ["50_plus", 50, Infinity]];
  for (const [band, low, high] of bands) rows.push([`accounts.p4_peak.${band}`, peaks.filter((p) => p.peak >= low && p.peak <= high).length]);

  rows.push(["relay_servers", scalar(db, "SELECT COUNT(*) FROM relay_servers WHERE legacy = 0")]);

  for (const [pack, count] of grouped(db, "SELECT pack AS k, COUNT(*) AS n FROM account_pack_grants GROUP BY pack ORDER BY pack")) {
    rows.push([`pack_grants.${pack}`, count]);
  }
  return rows;
}

// `0`, `1`, `2` and `3_plus`, each printed even when it holds nobody.
function buckets(db: Database.Database, prefix: string, perAccount: string): Row[] {
  const sizes = (db.prepare(perAccount).all() as { n: number }[]).map((r) => r.n);
  return [
    [`${prefix}.0`, sizes.filter((n) => n === 0).length],
    [`${prefix}.1`, sizes.filter((n) => n === 1).length],
    [`${prefix}.2`, sizes.filter((n) => n === 2).length],
    [`${prefix}.3_plus`, sizes.filter((n) => n >= 3).length],
  ];
}

function grouped(db: Database.Database, sql: string): Map<string, number> {
  const found = db.prepare(sql).all() as { k: string; n: number }[];
  return new Map(found.map((r) => [r.k, r.n]));
}

function scalar(db: Database.Database, sql: string, ...params: (string | number)[]): number {
  const row = db.prepare(sql).pluck().get(...params) as number | null;
  return row ?? 0;
}

function tableExists(db: Database.Database, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}
