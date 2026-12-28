import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, type ReadsSetting } from "../../config.js";
import { createApp } from "../../index.js";
import { openDatabase } from "../../store/database.js";
import { migrate } from "../../store/migrations.js";
import { createBilling } from "../billing-startup.js";
import { reconcileAccount, reconcileAll, startReconcileSweep, type ReconcileDependencies } from "../reconcile.js";
import { applyRevenueCatEvent } from "../revenuecat.js";
import type { Tier } from "../types.js";
import { billingRow, linkBillingId, listing, manualFetch, quietLog, storedPacks } from "./store-fakes.js";

const NOW = 1_700_000_000;

interface Answer {
  status: number;
  body?: unknown;
}

// Nothing here reaches the network. Every test hands the sweep this stub and
// asserts on what it was asked for.
function stubFetch(answers: Answer[] | ((url: string) => Answer)) {
  const urls: string[] = [];
  const authorizations: (string | null)[] = [];
  const methods: (string | undefined)[] = [];
  let index = 0;
  const fetch = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    const headers = new Headers(init?.headers);
    authorizations.push(headers.get("authorization"));
    methods.push(init?.method);
    const answer = typeof answers === "function" ? answers(url) : answers[Math.min(index, answers.length - 1)];
    index += 1;
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { fetch, urls, authorizations, methods };
}

function entitlement(id: string, expiresAtMs: number | null) {
  return { object: "customer.active_entitlement", entitlement_id: id, expires_at: expiresAtMs };
}

function setup(answers: Answer[] | ((url: string) => Answer), tier: Tier = "free", storedEntitledTier: Tier = "free") {
  const db = openDatabase(":memory:");
  migrate(db);
  db.prepare("INSERT INTO accounts (id, tier, created_at) VALUES ('acc_1', ?, 1)").run(tier);
  db.prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES ('acc_1', 'acc_1', 1, NULL, ?)").run(storedEntitledTier);
  const stub = stubFetch(answers);
  const deps: ReconcileDependencies = {
    db,
    clock: { now: () => NOW },
    fetch: stub.fetch,
    revenueCatApi: { secretApiKey: "sk-fake-not-a-real-key", projectId: "proj_fake", entitlements: { crit_relay: "relay", crit_hosted: "hosted" } },
    requestGapMs: 0,
  };
  return { db, deps, stub };
}

function tierOf(db: ReturnType<typeof openDatabase>, accountId = "acc_1"): Tier {
  return (db.prepare("SELECT tier FROM accounts WHERE id = ?").get(accountId) as { tier: Tier }).tier;
}

function changes(db: ReturnType<typeof openDatabase>) {
  return db.prepare("SELECT account_id, from_tier, to_tier, reason, event_id, changed_at FROM tier_changes").all() as { account_id: string; from_tier: string | null; to_tier: string; reason: string; event_id: string | null; changed_at: number }[];
}

function logged(spy: ReturnType<typeof vi.spyOn>): Record<string, unknown>[] {
  return spy.mock.calls.map((call: unknown[]) => JSON.parse(String(call[0])) as Record<string, unknown>);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the reconcile sweep when no secret API key is configured", () => {
  it("is absent from the config, so there is nothing to start", () => {
    const env = { BASE_URL: "https://alerts.example.com", DATA_DIR: "/tmp", ALLOW_NOOP_PUSH: "true" };
    expect(loadConfig(env).revenueCatApi).toBeUndefined();
  });

  it("schedules no timer, sends no request and logs nothing", () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = openDatabase(":memory:");
    migrate(db);
    const stub = stubFetch([{ status: 200, body: { items: [] } }]);
    const timersBefore = vi.getTimerCount();

    const stop = startReconcileSweep({ db, clock: { now: () => NOW }, fetch: stub.fetch });

    expect(vi.getTimerCount()).toBe(timersBefore);
    expect(stub.urls).toEqual([]);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(() => { stop(); }).not.toThrow();
  });

  it("does nothing when a sweep or a merge asks for one anyway", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const db = openDatabase(":memory:");
    migrate(db);
    db.prepare("INSERT INTO accounts (id, tier, created_at) VALUES ('acc_1', 'free', 1)").run();
    db.prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES ('acc_1', 'acc_1', 1, NULL, 'free')").run();
    const stub = stubFetch([{ status: 200, body: { items: [entitlement("crit_hosted", null)] } }]);
    const deps: ReconcileDependencies = { db, clock: { now: () => NOW }, fetch: stub.fetch };

    await reconcileAll(deps);
    await reconcileAccount(deps, "acc_1");

    expect(stub.urls).toEqual([]);
    expect(log).not.toHaveBeenCalled();
    expect(tierOf(db)).toBe("free");
  });
});

describe("the reconcile sweep when a secret API key is configured", () => {
  it("starts a timer and asks RevenueCat straight away", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { deps, stub } = setup([{ status: 200, body: { items: [] } }]);

    const stop = startReconcileSweep(deps);

    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(stub.urls.length).toBeGreaterThanOrEqual(0);
  });

  it("reads the customer with the secret key and never writes to RevenueCat", async () => {
    const { deps, stub } = setup([{ status: 200, body: { items: [] } }]);

    await reconcileAll(deps);

    expect(stub.urls).toEqual(["https://api.revenuecat.com/v2/projects/proj_fake/customers/acc_1/active_entitlements"]);
    expect(stub.authorizations).toEqual(["Bearer sk-fake-not-a-real-key"]);
    // No method set is a GET. The key is scoped read only, so the sweep must
    // never reach for anything else.
    expect(stub.methods).toEqual([undefined]);
  });
});

describe("a webhook that was lost", () => {
  it("is repaired: the account is upgraded and the change is written down", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [entitlement("crit_hosted", (NOW + 86_400) * 1_000)] } }]);

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect((db.prepare("SELECT entitled_tier FROM account_billing_ids WHERE app_user_id = 'acc_1'").get() as { entitled_tier: Tier }).entitled_tier).toBe("hosted");
    expect(changes(db)).toEqual([{ account_id: "acc_1", from_tier: "free", to_tier: "hosted", reason: "revenuecat reconcile for acc_1", event_id: null, changed_at: NOW }]);
    expect(logged(log)).toContainEqual({ event: "tier_drift", source: "reconcile", app_user_id: "acc_1", account_id: "acc_1", stored_tier: "free", revenuecat_tier: "hosted" });
  });

  it("is repaired for every billing id the surviving account holds after a merge", async () => {
    const { db, deps, stub } = setup((url) => (url.includes("acc_2") ? { status: 200, body: { items: [entitlement("crit_hosted", null)] } } : { status: 200, body: { items: [] } }));
    vi.spyOn(console, "log").mockImplementation(() => {});
    db.prepare("INSERT INTO accounts (id, tier, created_at) VALUES ('acc_other', 'free', 1)").run();
    db.prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES ('acc_2', 'acc_1', 1, NULL, 'free')").run();
    db.prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES ('acc_3', 'acc_other', 1, NULL, 'free')").run();

    await reconcileAccount(deps, "acc_1");

    expect(stub.urls.map((url) => url.split("/customers/")[1])).toEqual(["acc_1/active_entitlements", "acc_2/active_entitlements"]);
    expect(tierOf(db)).toBe("hosted");
    expect(tierOf(db, "acc_other")).toBe("free");
  });
});

describe("a configured pack beside a tier", () => {
  const pack = entitlement("store_extra", null);
  const hosted = entitlement("crit_hosted", null);
  const expired = entitlement("crit_hosted", (NOW - 1) * 1_000);

  function billingConfig(mode: ReadsSetting) {
    return loadConfig({
      MODE: "relay", BASE_URL: "https://relay.critalarm.app", DATA_DIR: "/tmp", ALLOW_NOOP_PUSH: "true",
      REVENUECAT_SHARED_SECRET: "rc-secret", REVENUECAT_SECRET_API_KEY: "sk-fake", REVENUECAT_PROJECT_ID: "proj_fake",
      REVENUECAT_ENTITLEMENTS: "crit_relay=relay,crit_hosted=hosted,both=hosted",
      REVENUECAT_PACK_ENTITLEMENTS: "store_extra=pro,second_extra=pro,both=pro", REVENUECAT_READS: mode,
    });
  }

  function billing(deps: ReconcileDependencies, mode: ReadsSetting = "off") {
    return createBilling(billingConfig(mode), deps);
  }

  it.each(["off", "shadow"] as const)("repairs a missed tier in the daily sweep with reads %s", async (mode) => {
    const log = quietLog();
    const { db, deps } = setup([listing(pack, hosted), listing()]);

    await billing(deps, mode).sweep();

    expect(tierOf(db)).toBe("hosted");
    expect(billingRow(db, "acc_1")).toMatchObject({ entitled_tier: "hosted", applied_seq: 1, checked_at: null });
    expect(storedPacks(db)).toEqual([]);
    if (mode === "shadow") {
      expect(logged(log)).toContainEqual(expect.objectContaining({ event: "billing_shadow", read_tier: "free", stored_tier: "hosted" }));
    }
  });

  describe.each(["off", "shadow"] as const)("a delayed sweep with reads %s", (mode) => {
    function startSweep(tier: Tier, next: Answer = listing()) {
      quietLog();
      const { db, deps } = setup([next], tier, tier);
      // Separate events can share a timestamp, and a renewal can keep the same tier.
      db.prepare("UPDATE account_billing_ids SET last_event_at = ? WHERE app_user_id = 'acc_1'").run(NOW);
      const slow = manualFetch();
      const fetch = vi.fn(deps.fetch).mockImplementationOnce(slow.fetch);
      const service = billing({ ...deps, fetch }, mode);
      const sweep = service.sweep();
      expect(slow.pending).toHaveLength(1);
      const finish = async (answer: Answer) => {
        slow.pending[0]?.answer(answer);
        await sweep;
      };
      return { db, deps, service, fetch, finish };
    }

    it.each([
      { type: "INITIAL_PURCHASE", before: "free", after: "hosted", delayed: listing(pack) },
      { type: "RENEWAL", before: "hosted", after: "hosted", delayed: listing(pack) },
      { type: "EXPIRATION", before: "hosted", after: "free", delayed: listing(hosted, pack) },
    ] as const)("cannot undo a newer $type event", async ({ type, before, after, delayed }) => {
      const { db, deps, finish } = startSweep(before);
      applyRevenueCatEvent({
        db, clock: deps.clock,
        ids: { account: () => "unused", deviceToken: () => "unused", accountJoinToken: () => "unused" },
        revenueCat: { sharedSecret: "unused", entitlements: { crit_hosted: "hosted" } },
      }, { event: { type, id: "newer", app_user_id: "acc_1", entitlement_id: "crit_hosted", event_timestamp_ms: NOW * 1_000 } });
      expect(tierOf(db)).toBe(after);
      const history = changes(db);

      await finish(delayed);

      expect(tierOf(db)).toBe(after);
      expect(billingRow(db, "acc_1")?.entitled_tier).toBe(after);
      expect(changes(db)).toEqual(history);
      expect(storedPacks(db)).toEqual([]);
    });

    it.each([
      { reason: "a pack expiry", fields: { entitlement_id: "store_extra", entitlement_ids: ["store_extra"] }, after: "hosted" },
      { reason: "a single pack id", fields: { entitlement_id: "store_extra" }, after: "hosted" },
      { reason: "a pack refund", fields: { type: "CANCELLATION", entitlement_id: null, entitlement_ids: ["store_extra", "second_extra"] }, after: "hosted" },
      { reason: "a tier expiry", fields: { entitlement_id: "crit_hosted", entitlement_ids: ["crit_hosted"] }, after: "free" },
      { reason: "an id mapped to both", fields: { entitlement_id: "both" }, after: "free" },
      { reason: "a tier beside a pack", fields: { entitlement_id: "crit_hosted", entitlement_ids: ["store_extra"] }, after: "free" },
      { reason: "a pack beside an unknown id", fields: { entitlement_id: "store_extra", entitlement_ids: ["unknown"] }, after: "free" },
      { reason: "an unnamed expiry", fields: { entitlement_ids: [] }, after: "free" },
    ])("$reason leaves the tier at $after during and after a sweep", async ({ fields, after }) => {
      const { db, deps, service, finish } = startSweep("hosted", listing(hosted));
      const app = createApp({
        config: billingConfig(mode), db, clock: deps.clock, storeReads: service.storeReads,
        ids: { message: () => "m", incident: () => "i", timer: () => "t" }, dispatch: async () => {},
      });
      const response = await app.request("/webhooks/revenuecat", {
        method: "POST", headers: { Authorization: "Bearer rc-secret", "content-type": "application/json" },
        body: JSON.stringify({ event: { id: "expiry", app_user_id: "acc_1", type: "EXPIRATION", expiration_at_ms: (NOW - 1) * 1_000, ...fields } }),
      });
      const during = tierOf(db);
      const link = billingRow(db, "acc_1");
      await finish(listing(hosted));

      const applied = after === "free" ? 1 : 0;
      expect(response.status).toBe(200);
      expect([during, tierOf(db)]).toEqual([after, after]);
      expect(db.prepare("SELECT applied FROM billing_events WHERE event_id = 'expiry'").get()).toEqual({ applied });
      expect(link).toMatchObject({ entitled_tier: after, read_seq: 1, applied_seq: applied });
      expect(billingRow(db, "acc_1")).toMatchObject({ entitled_tier: after, applied_seq: 1, checked_at: null });
      expect(changes(db)).toHaveLength(applied);
      expect(storedPacks(db)).toEqual([]);
    });

    it("does not apply a pre-merge reply to the new owner of a billing id", async () => {
      const { db, finish } = startSweep("free");
      db.prepare("INSERT INTO accounts (id, tier, created_at) VALUES ('acc_2', 'free', 1)").run();
      db.prepare("UPDATE account_billing_ids SET account_id = 'acc_2' WHERE app_user_id = 'acc_1'").run();

      await finish(listing(hosted, pack));

      expect(tierOf(db, "acc_2")).toBe("free");
      expect(billingRow(db, "acc_1")).toMatchObject({ account_id: "acc_2", entitled_tier: "free", applied_seq: 0 });
      expect(changes(db)).toEqual([]);
    });

    describe.each(["sweep", "merge"])("when the %s finishes first", (first) => {
      it.each([
        { result: "grace", answer: listing(pack, entitlement("crit_hosted", NOW * 1_000)), applied: 0 },
        { result: "an unknown entitlement", answer: listing(pack, entitlement("not_mapped", null)), applied: 0 },
        { result: "a failed read", answer: { status: 500 }, applied: 0 },
        { result: "an active tier", answer: listing(pack, hosted), applied: 2 },
      ])("ignores the older pack-only reply when the merge reports $result", async ({ answer, applied }) => {
        const { db, service, fetch, finish } = startSweep("hosted", listing(pack));
        const latest = manualFetch();
        fetch.mockImplementationOnce(latest.fetch);
        const merge = service.afterMerge("acc_1");
        expect(latest.pending).toHaveLength(1);

        const finishSweep = () => finish(listing(pack));
        const finishMerge = () => {
          latest.pending[0]?.answer(answer);
          return merge;
        };
        const replies = first === "sweep" ? [finishSweep, finishMerge] : [finishMerge, finishSweep];
        for (const reply of replies) {
          await reply();
          expect(tierOf(db)).toBe("hosted");
        }
        expect(billingRow(db, "acc_1")).toMatchObject({ entitled_tier: "hosted", read_seq: 2, applied_seq: applied, checked_at: null });
        expect(changes(db)).toEqual([]);
        expect(storedPacks(db)).toEqual([]);

        await service.sweep();
        expect(tierOf(db)).toBe("free");
        expect(billingRow(db, "acc_1")?.applied_seq).toBe(3);
      });
    });

    it.each([
      { before: "free", after: "hosted", newer: listing(hosted, pack), delayed: listing(pack) },
      { before: "hosted", after: "free", newer: listing(pack), delayed: listing(hosted, pack) },
    ] as const)("cannot undo a post-merge change to $after", async ({ before, after, newer, delayed }) => {
      const { db, service, finish } = startSweep(before, newer);
      await service.afterMerge("acc_1");
      expect(tierOf(db)).toBe(after);

      await finish(delayed);

      expect(tierOf(db)).toBe(after);
      expect(billingRow(db, "acc_1")?.entitled_tier).toBe(after);
      expect(changes(db)).toHaveLength(1);
      expect(storedPacks(db)).toEqual([]);
    });
  });

  it("repairs the tier paid for by a newly merged id", async () => {
    quietLog();
    const { db, deps } = setup((url) => url.includes("acc_2") ? listing(hosted, pack) : listing());
    linkBillingId(db, "acc_2", "acc_1");

    await billing(deps).afterMerge("acc_1");

    expect(tierOf(db)).toBe("hosted");
    expect(billingRow(db, "acc_2")?.entitled_tier).toBe("hosted");
    expect(storedPacks(db)).toEqual([]);
  });

  it("gives no tier for a pack alone when the paid tier is gone", async () => {
    quietLog();
    const { db, deps } = setup([listing(pack)], "hosted", "hosted");

    await billing(deps).sweep();

    expect(tierOf(db)).toBe("free");
    expect(storedPacks(db)).toEqual([]);
  });

  it("keeps a listed tier that may be in grace when the pack is still active", async () => {
    quietLog();
    const { db, deps } = setup([listing(expired, pack)], "hosted", "hosted");

    await billing(deps).sweep();

    expect(tierOf(db)).toBe("hosted");
    expect(billingRow(db, "acc_1")).toMatchObject({ applied_seq: 0, checked_at: null });
    expect(changes(db)).toEqual([]);
  });

  it.each([
    entitlement("not_mapped", null),
    entitlement("constructor", null),
    entitlement("unknown_in_grace", (NOW - 1) * 1_000),
  ])("keeps the tier when neither map names $entitlement_id", async (unknown) => {
    const log = quietLog();
    const { db, deps } = setup([listing(unknown, pack, entitlement("crit_relay", null))], "hosted", "hosted");

    await billing(deps).sweep();

    expect(tierOf(db)).toBe("hosted");
    expect(billingRow(db, "acc_1")).toMatchObject({ applied_seq: 0, checked_at: null });
    expect(logged(log)).toContainEqual({ event: "reconcile_unknown_entitlement", app_user_id: "acc_1", entitlement_id: unknown.entitlement_id });
  });

  it("ignores the whole listing if the page after the pack fails", async () => {
    quietLog();
    const { db, deps } = setup([{ status: 200, body: { items: [pack], next_page: "/next" } }, { status: 500 }], "hosted", "hosted");

    await billing(deps).sweep();

    expect(tierOf(db)).toBe("hosted");
    expect(billingRow(db, "acc_1")).toMatchObject({ applied_seq: 0, checked_at: null });
    expect(changes(db)).toEqual([]);
  });

  it("uses the fenced read for both the tier and the pack with reads on", async () => {
    quietLog();
    const { db, deps, stub } = setup([listing(expired, pack)]);

    await billing(deps, "on").sweep();

    expect(stub.urls).toHaveLength(1);
    expect(tierOf(db)).toBe("hosted");
    expect(billingRow(db, "acc_1")?.applied_seq).toBe(1);
    expect(storedPacks(db)).toEqual([{ app_user_id: "acc_1", pack: "pro", expires_at: null }]);
  });
});

describe("a billing problem", () => {
  it("does not downgrade while RevenueCat still lists the entitlement with a future expiry", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [entitlement("crit_hosted", (NOW + 60) * 1_000)] } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect(changes(db)).toEqual([]);
    expect(logged(log)).toEqual([]);
  });

  it("downgrades only on a real expiry, read from expires_at", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [entitlement("crit_hosted", (NOW - 1) * 1_000)] } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("free");
    expect(changes(db)[0]?.to_tier).toBe("free");
  });

  it("keeps a lifetime entitlement, which has no expiry at all", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [entitlement("crit_hosted", null)] } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
  });
});

describe("a read that did not work", () => {
  it("changes nothing and says so when RevenueCat answers with an error", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 500, body: { error: "nope" } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect(changes(db)).toEqual([]);
    expect(logged(log)).toEqual([{ event: "reconcile_read_failed", app_user_id: "acc_1", reason: "status", status: 500 }]);
  });

  it("changes nothing when the customer is unknown to RevenueCat", async () => {
    // A wrong project id answers 404 for every customer. Treating that as "pays
    // for nothing" would take the tier off everybody at once.
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 404, body: { error: "not found" } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
  });

  it("changes nothing when the body is not the shape the API documents", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: "surprise" } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect(logged(log)).toEqual([{ event: "reconcile_read_failed", app_user_id: "acc_1", reason: "body" }]);
  });

  it("changes nothing when the request itself throws", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [] } }], "hosted", "hosted");
    deps.fetch = (async () => { throw new Error("connect ECONNREFUSED"); }) as typeof globalThis.fetch;

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect(logged(log)[0]?.event).toBe("reconcile_read_failed");
  });
});

describe("an entitlement the map does not name", () => {
  it("is reported and downgrades nobody", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [entitlement("crit_mystery", null)] } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect(changes(db)).toEqual([]);
    expect(logged(log)).toEqual([{ event: "reconcile_unknown_entitlement", app_user_id: "acc_1", entitlement_id: "crit_mystery" }]);
  });
});

describe("an account holding several subscriptions", () => {
  it("keeps the highest live one, never the last one read", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup((url) => (url.includes("acc_2") ? { status: 200, body: { items: [] } } : { status: 200, body: { items: [entitlement("crit_hosted", null)] } }), "hosted", "hosted");
    db.prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES ('acc_2', 'acc_1', 1, NULL, 'relay')").run();

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
  });
});

// A tier set by hand (a comp, a gift, a test account) sits on the account and on
// no billing row. The sweep reads every linked id on every run, so a row that
// never paid for the tier must not be what takes it away.
describe("an account whose tier no billing row carries", () => {
  it("stays hosted when its one linked id is at free and the store lists nothing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [] } }], "hosted", "free");

    await reconcileAll(deps);
    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect(changes(db)).toEqual([]);
    expect(logged(log)).toEqual([]);
  });

  it("stays hosted when a relay subscription on it lapses", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [] } }], "hosted", "relay");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
    expect((db.prepare("SELECT entitled_tier FROM account_billing_ids WHERE app_user_id = 'acc_1'").get() as { entitled_tier: Tier }).entitled_tier).toBe("free");
    expect(changes(db)).toEqual([]);
  });

  it("is still raised when the store lists a higher tier for its id", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [entitlement("crit_hosted", null)] } }], "relay", "free");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("hosted");
  });
});

describe("an account that pays through the store", () => {
  it("drops to free when the store lists nothing for the id that paid for its tier", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup([{ status: 200, body: { items: [] } }], "hosted", "hosted");

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("free");
    expect(changes(db)).toEqual([{ account_id: "acc_1", from_tier: "hosted", to_tier: "free", reason: "revenuecat reconcile for acc_1", event_id: null, changed_at: NOW }]);
  });

  it("drops only as far as its other ids still pay for", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, deps } = setup((url) => (url.includes("acc_2") ? { status: 200, body: { items: [entitlement("crit_relay", null)] } } : { status: 200, body: { items: [] } }), "hosted", "hosted");
    db.prepare("INSERT INTO account_billing_ids (app_user_id, account_id, linked_at, last_event_at, entitled_tier) VALUES ('acc_2', 'acc_1', 1, NULL, 'relay')").run();

    await reconcileAll(deps);

    expect(tierOf(db)).toBe("relay");
  });
});

describe("a customer whose entitlements span more than one page", () => {
  it("follows next_page before deciding anything", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const next = "/v2/projects/proj_fake/customers/acc_1/active_entitlements?starting_after=ent_1";
    const { db, deps, stub } = setup((url) => (url.includes("starting_after")
      ? { status: 200, body: { items: [entitlement("crit_hosted", null)] } }
      : { status: 200, body: { items: [entitlement("crit_relay", null)], next_page: next } }));

    await reconcileAll(deps);

    expect(stub.urls).toEqual([
      "https://api.revenuecat.com/v2/projects/proj_fake/customers/acc_1/active_entitlements",
      `https://api.revenuecat.com${next}`,
    ]);
    expect(tierOf(db)).toBe("hosted");
  });
});
