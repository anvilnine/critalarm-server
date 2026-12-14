import { serve } from "@hono/node-server";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { createApp } from "./index.js";
import { ensureSelfHostedIdentity } from "./admin/credentials.js";
import { IncidentService } from "./incident/service.js";
import { startTimerScanner } from "./incident/scanner.js";
import { startHistoryPrune } from "./retention/prune.js";
import { openDatabase } from "./store/database.js";
import { migrate } from "./store/migrations.js";
import type { Dispatch } from "./domain-events.js";
import type { IdGenerator } from "./incident/types.js";
import { ApnsSender } from "./push/apns.js";
import { ApnsProviderToken } from "./push/apns-token.js";
import { FcmSender } from "./push/fcm.js";
import { PushDispatcher } from "./push/dispatcher.js";
import type { PushSender } from "./push/types.js";
import { RelayClient, RelayKeyError } from "./relay/client.js";
import { runAfterListen } from "./relay/startup.js";
import { createAuthHandler } from "./auth/better-auth.js";
import { createBilling } from "./tier/billing-startup.js";
import { createChecks } from "./check/startup.js";
import { loggedPath } from "./request-log.js";
import { warnRelayPlainHash } from "./startup-warnings.js";

const config = loadConfig(process.env);
warnRelayPlainHash(config);
const db = openDatabase(join(config.dataDir, "critalarm.sqlite"));
migrate(db);
const selfHosted = config.mode === "selfhosted";
const identity = selfHosted ? ensureSelfHostedIdentity(db) : undefined;
if (identity?.firstBoot) console.log(`admin token: ${identity.token}`);
const clock = { now: () => Math.floor(Date.now() / 1000) };
const ids: IdGenerator = {
  message: () => `m_${crypto.randomUUID()}`,
  incident: () => `inc_${crypto.randomUUID()}`,
  timer: () => `tm_${crypto.randomUUID()}`,
};
// 501, not 204. The dispatcher counts any 2xx as delivered, so a 2xx here
// booked every push to a platform with no provider configured as delivered
// when none had been sent. Before FCM was added to the dev server, every
// Android push was counted and none went out.
const noop: PushSender = { send: async () => ({ status: 501, stale: false }) };
// One provider token for the one APNs key. The alarm sender and the weekly
// check sender are both given it, so Apple sees a single token being refreshed.
const apnsToken = config.apns === undefined ? undefined : new ApnsProviderToken(config.apns);
const apnsSender =
  config.apns === undefined || apnsToken === undefined
    ? undefined
    : new ApnsSender({ ...config.apns, clock, providerToken: apnsToken });
const apns: PushSender = apnsSender ?? noop;
const fcm = config.fcm === undefined ? noop : new FcmSender({ ...config.fcm, clock, fetch });
// api.md §4.5, the weekly check. It has its own senders and its own scan, and
// the only thing it adds here is a note of when an alarm last reached a
// device: one number put in a map after the alarm send has returned, written
// to the database later by the check scan. On a self-hosted server, or with
// WEEKLY_CHECKS=off, `noting` hands back the sender it was given.
const checks = createChecks(config, { db, clock, fetch, ...(apnsToken === undefined ? {} : { apnsToken }) });
const dispatcher = new PushDispatcher(
  db,
  { apns: checks.noting(apns), fcm: checks.noting(fcm), liveActivity: apnsSender },
  clock,
);
const incidents = new IncidentService(db, clock, ids);
const relay = selfHosted
  ? new RelayClient({
      db,
      relayUrl: config.relayUrl,
      baseUrl: config.baseUrl,
      relayContent: config.relayContent,
      plainHash: config.relayPlainHash !== "off",
      ...(config.relayRegistrationSecret === undefined ? {} : { registrationSecret: config.relayRegistrationSecret }),
    })
  : undefined;
const dispatch: Dispatch = async (events) => {
  if (relay !== undefined) {
    try {
      await relay.forward(events);
    } catch (error: unknown) {
      // A key failure is already logged once by the client, which is backing
      // off. The client counts the forwards dropped here, and the line that ends
      // the wait reports the count. There is no line per event.
      if (!(error instanceof RelayKeyError)) console.error("relay forward failed", error);
    }
    return;
  }
  return dispatcher.dispatch(events);
};
// api.md §3.7. Undefined when no Apple or Google credential is configured, and
// the server still serves the other routes.
const authHandler = selfHosted ? undefined : createAuthHandler(config, db, clock);
// Guard 4: read entitlements back from RevenueCat instead of trusting the
// webhook. With no REVENUECAT_SECRET_API_KEY this schedules nothing, which is
// the state every self-hosted server stays in. Which path the reads take is
// REVENUECAT_READS (api.md §4.3), and unset is the reconcile sweep as it was.
const billing = createBilling(config, { db, clock, fetch });
const stopReconcile = billing.start();
// After a merge the surviving account holds billing ids it did not hold a
// moment ago. Reading those back is a network call, so the route starts
// it after the transaction and sends the response without waiting.
const reconcileAfterMerge = (accountId: string) => {
  void billing.afterMerge(accountId).catch((error: unknown) => {
    console.error("revenuecat reconcile failed", error);
  });
};
const app = createApp({
  config,
  db,
  clock,
  ids,
  dispatch,
  ...(relay === undefined ? {} : { relayChallenge: (value: string) => relay.isRelayChallenge(value) }),
  reconcileAccount: reconcileAfterMerge,
  ...(authHandler === undefined ? {} : { authHandler }),
  ...(billing.storeReads === undefined ? {} : { storeReads: billing.storeReads }),
});

const stop = startTimerScanner(incidents, dispatch, 250);
// api.md §4.2. Retention, on its own slower timer: the window moves by a day,
// so once an hour is enough. On a self-hosted server this starts nothing, and
// an unset mode is read as self-hosted so nothing is ever deleted by accident.
const stopPrune = startHistoryPrune(db, clock, config.mode ?? "selfhosted");
// Once a minute. It does nothing until a device enrols.
const stopChecks = checks.start();
// One line per request, off unless asked for. Proving what the server did
// during device testing meant reading the SQLite file, because nothing was
// logged at all. Method, path, status and duration only: no tokens, no
// message bodies, no push tokens. Wrapped around fetch rather than added as
// Hono middleware, because middleware registered after the routes never runs.
const logRequests = process.env.LOG_REQUESTS === "true";
const handler: typeof app.fetch = logRequests
  ? async (request, ...rest) => {
      const startedAt = Date.now();
      const response = await app.fetch(request, ...rest);
      console.log(
        `${request.method} ${loggedPath(new URL(request.url).pathname)} ${response.status} ${Date.now() - startedAt}ms`,
      );
      return response;
    }
  : app.fetch;
// See runAfterListen: listen first, then register with the relay, then catch up
// on timers that came due while the server was down.
await runAfterListen(
  (onListening) => {
    serve({ fetch: handler, port: config.port }, onListening);
  },
  {
    ...(relay === undefined ? {} : { register: () => relay.registerAtStartup() }),
    scanDue: async () => {
      await dispatch(incidents.scanDue());
    },
  },
);
const shutdown = () => {
  stop();
  stopPrune();
  stopChecks();
  stopReconcile();
  apnsSender?.close();
  db.close();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
