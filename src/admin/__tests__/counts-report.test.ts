import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectCounts, openReadOnly, parseCountsArgs, reportCounts } from "../counts-report.js";
import { openDatabase } from "../../store/database.js";
import { migrate } from "../../store/migrations.js";

const now = Date.UTC(2026, 11, 19) / 1000;
const day = 86400;
const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1000;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "counts-"));
  path = join(dir, "critalarm.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function seed(db: Database.Database): void {
  const account = db.prepare("INSERT INTO accounts (id, tier, created_at, merged_into) VALUES (?, ?, ?, ?)");
  account.run("acc_a1", "free", at(2026, 10, 5), null);
  account.run("acc_a2", "free", at(2026, 11, 10), null);
  account.run("acc_a3", "relay", at(2026, 11, 20), null);
  account.run("acc_a4", "hosted", at(2026, 11, 25), null);
  account.run("acc_a5", "free", at(2026, 11, 2), "acc_a1");
  account.run("acc_a6", "relay", at(2026, 12, 1), null);
  account.run("acc_a7", "free", at(2026, 12, 2), null);

  const device = db.prepare("INSERT INTO devices (id, account_id, device_token_hash, platform, push_token, last_seen) VALUES (?, ?, ?, ?, 'p', ?)");
  device.run("dv_1", "acc_a1", "h1", "ios", now - 1 * day);
  device.run("dv_2", "acc_a2", "h2", "android", now - 10 * day);
  device.run("dv_3", "acc_a3", "h3", "macos", now - 40 * day);
  device.run("dv_4", "acc_a3", "h4", "ios", now - 2 * day);
  device.run("dv_5", "acc_a6", "h5", "ios", now - 29 * day);

  const topic = db.prepare("INSERT INTO topics (id, account_id, name, base_url, topic_hash, critical, repeat_interval_s, max_ring_s, desk_timer_s, relay_content, created_at) VALUES (?, ?, ?, 'u', ?, ?, 60, 600, 600, 'none', 0)");
  topic.run("t2", "acc_a2", "secret-name-one", "x2", 0);
  topic.run("t3a", "acc_a3", "n3a", "x3a", 1);
  topic.run("t3b", "acc_a3", "n3b", "x3b", 1);
  topic.run("t3c", "acc_a3", "n3c", "x3c", 0);
  topic.run("t4", "acc_a4", "n4", "x4", 1);
  topic.run("t6a", "acc_a6", "n6a", "x6a", 0);
  topic.run("t6b", "acc_a6", "n6b", "x6b", 0);

  const incident = db.prepare("INSERT INTO incidents (id, topic_id, state, opened_at, acked_at, last_message_at) VALUES (?, ?, ?, 1, ?, 1)");
  incident.run("inc_1", "t3a", "closed", 5);
  incident.run("inc_2", "t4", "open", null);

  const message = db.prepare("INSERT INTO messages (id, topic_id, title, body, priority, created_at) VALUES (?, ?, ?, 'private body', 3, 1)");
  message.run("m1", "t2", "Disk full");
  message.run("m2", "t3a", "Crit Alarm test");
  message.run("m3", "t3a", "Real alert");
  message.run("m4", "t4", "Crit Alarm test");
  message.run("m5", "t4", "Crit Alarm test");

  const usage = db.prepare("INSERT INTO relay_p4_usage (account_id, day_start, count) VALUES (?, ?, ?)");
  usage.run("acc_a2", at(2026, 12, 1), 3);
  usage.run("acc_a3", at(2026, 12, 1), 30);
  usage.run("acc_a3", at(2026, 12, 2), 60);
  usage.run("acc_a4", at(2026, 12, 1), 25);
  usage.run("acc_a6", at(2026, 12, 1), 5);
  usage.run("acc_a7", at(2026, 12, 1), 4);

  db.prepare("INSERT INTO account_identities (user_id, account_id, linked_at) VALUES ('u1', 'acc_a1', 1)").run();
  db.prepare("INSERT INTO account_identities (user_id, account_id, linked_at) VALUES ('u2', 'acc_a3', 1)").run();

  const relay = db.prepare("INSERT INTO relay_servers (id, base_url, version, relay_key_hash, created_at, legacy) VALUES (?, ?, '1', ?, 1, ?)");
  relay.run("r1", "https://one.example", "k1", 0);
  relay.run("r2", "https://two.example", "k2", 0);
  relay.run("r3", "https://old.example", "k3", 1);

  const pack = db.prepare("INSERT INTO account_pack_grants (account_id, pack, reason, granted_at) VALUES (?, ?, 'r', 1)");
  pack.run("acc_a2", "alpha");
  pack.run("acc_a3", "alpha");
  pack.run("acc_a4", "beta");
}

function seededDb(): Database.Database {
  const db = openDatabase(path);
  migrate(db);
  seed(db);
  return db;
}

function numbers(db: Database.Database, mode: "selfhosted" | "relay" | "hosted" = "hosted"): Record<string, number> {
  return Object.fromEntries(collectCounts(db, mode, now));
}

describe("critalarm counts", () => {
  it("prints every number from the seeded database", () => {
    const db = seededDb();
    expect(numbers(db)).toEqual({
      "accounts.by_tier.free": 3,
      "accounts.by_tier.relay": 2,
      "accounts.by_tier.hosted": 1,
      "accounts.created.2026-10": 1,
      "accounts.created.2026-11": 3,
      "accounts.created.2026-12": 2,
      "devices.by_platform.ios": 3,
      "devices.by_platform.android": 1,
      "devices.by_platform.macos": 1,
      "accounts.device_seen_7d": 2,
      "accounts.device_seen_30d": 4,
      "accounts.topics.0": 2,
      "accounts.topics.1": 2,
      "accounts.topics.2": 1,
      "accounts.topics.3_plus": 1,
      "accounts.critical_topics.0": 4,
      "accounts.critical_topics.1": 1,
      "accounts.critical_topics.2": 1,
      "accounts.critical_topics.3_plus": 0,
      "accounts.with_message": 2,
      "accounts.only_test_messages": 1,
      "accounts.with_incident": 2,
      "accounts.with_acked_incident": 1,
      "accounts.with_identity": 2,
      "accounts.p4_peak.1_4": 2,
      "accounts.p4_peak.5_24": 1,
      "accounts.p4_peak.25_49": 1,
      "accounts.p4_peak.50_plus": 1,
      "relay_servers": 2,
      "pack_grants.alpha": 2,
      "pack_grants.beta": 1,
    });
    db.close();
  });

  it("does not count an account whose only message is the setup test as having a real message", () => {
    const db = openDatabase(":memory:");
    migrate(db);
    db.prepare("INSERT INTO accounts (id, tier, created_at) VALUES ('acc_x', 'free', 1)").run();
    db.prepare("INSERT INTO topics (id, account_id, name, base_url, topic_hash, critical, repeat_interval_s, max_ring_s, desk_timer_s, relay_content, created_at) VALUES ('t', 'acc_x', 'n', 'u', 'h', 1, 60, 600, 600, 'none', 0)").run();
    db.prepare("INSERT INTO messages (id, topic_id, title, body, priority, created_at) VALUES ('m', 't', 'Crit Alarm test', '', 5, 1)").run();
    const counted = numbers(db);
    expect(counted["accounts.with_message"]).toBe(0);
    expect(counted["accounts.only_test_messages"]).toBe(1);
    db.close();
  });

  it("prints zero counts as 0, one line per number, and the same numbers as JSON", () => {
    const db = seededDb();
    const text = reportCounts(db, "hosted", false, now);
    expect(text.split("\n")).toContain("accounts.critical_topics.3_plus 0");
    expect(text.split("\n")[0]).toBe("accounts.by_tier.free 3");
    expect(JSON.parse(reportCounts(db, "hosted", true, now))).toEqual(numbers(db));
    db.close();
  });

  it("leaves a table that does not exist yet out, and counts it once it does", () => {
    const db = seededDb();
    expect(numbers(db)).not.toHaveProperty("topics.with_heartbeat");
    expect(numbers(db)).not.toHaveProperty("devices.watching");
    db.exec("CREATE TABLE heartbeats (topic_id TEXT); CREATE TABLE device_watches (device_id TEXT);");
    expect(numbers(db)["topics.with_heartbeat"]).toBe(0);
    expect(numbers(db)["devices.watching"]).toBe(0);
    db.exec("INSERT INTO heartbeats VALUES ('t2'), ('t4'); INSERT INTO device_watches VALUES ('dv_1');");
    expect(numbers(db)["topics.with_heartbeat"]).toBe(2);
    expect(numbers(db)["devices.watching"]).toBe(1);
    db.close();
  });

  it("prints only the heartbeat count in selfhosted mode", () => {
    const db = seededDb();
    db.exec("CREATE TABLE heartbeats (topic_id TEXT); CREATE TABLE device_watches (device_id TEXT); INSERT INTO heartbeats VALUES ('t2');");
    expect(collectCounts(db, "selfhosted", now)).toEqual([["topics.with_heartbeat", 1]]);
    db.close();
  });

  it("prints no id, topic name, email or message text", () => {
    const db = seededDb();
    db.exec("CREATE TABLE heartbeats (topic_id TEXT); CREATE TABLE device_watches (device_id TEXT);");
    const output = reportCounts(db, "hosted", false, now) + reportCounts(db, "hosted", true, now);
    for (const leak of ["acc_", "tk_", "dv_", "secret-name-one", "private body", "Disk full", "@"]) expect(output).not.toContain(leak);
    db.close();
  });

  it("leaves the database file byte for byte the same", () => {
    seededDb().close();
    const digest = () => createHash("sha256").update(readFileSync(path)).digest("hex");
    const before = digest();
    const readOnly = openReadOnly(path);
    reportCounts(readOnly, "hosted", false, now);
    reportCounts(readOnly, "hosted", true, now);
    expect(() => readOnly.exec("DELETE FROM accounts")).toThrow();
    readOnly.close();
    expect(digest()).toBe(before);
  });

  it("accepts nothing but --json", () => {
    expect(parseCountsArgs([])).toEqual({ json: false });
    expect(parseCountsArgs(["--json"])).toEqual({ json: true });
    expect(parseCountsArgs(["--yaml"])).toBeUndefined();
    expect(parseCountsArgs(["--json", "x"])).toBeUndefined();
  });
});
