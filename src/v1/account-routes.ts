import type Database from "better-sqlite3";
import type { Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import type { IdentityResolver } from "../auth/identity.js";
import type { TokenRevoker } from "../auth/revoke.js";
import { jsonBody, textBody } from "../body-limit.js";
import type { ServerMode } from "../config.js";
import type { Clock } from "../incident/types.js";
import { deleteAccountRequest, linkIdentity, mergeAccounts, mintJoinToken, switchAccount } from "./accounts.js";
import type { V1Env } from "./auth.js";
import { listIdentities, removeIdentity } from "./identities.js";

// `intent` is the app telling the server which screen the person was on
// (api.md §3.7). Absent means "sign_in", so a client that never sends it
// behaves exactly as it did in 1.12.0. Any other value fails the parse and
// answers 400, which is why this is an enum and not a string.
//
// `proof_token` is read under "link" only, and "sign_in" never reads it, so it
// is not typed here: a sign_in carrying a proof_token of any shape answers
// exactly as one without it. Under "link" anything but a string is no proof.
const linkSchema = z.object({
  identity_token: z.string().min(1),
  intent: z.enum(["sign_in", "link"]).optional(),
  proof_token: z.unknown().optional(),
});

const destinationSchema = z.object({ identity_token: z.string().min(1), into_account: z.string().min(1) });
const deleteSchema = z.object({ identity_token: z.string().min(1).optional() });
const removeSchema = z.object({ identity_token: z.string().optional() });

function deleteBody(raw: string): unknown {
  return raw.trim() === "" ? {} : JSON.parse(raw);
}

type AccountDeps = {
  db: Database.Database;
  clock: Clock;
  identities: IdentityResolver;
  revoke: TokenRevoker;
  mode: ServerMode;
  // Guard 4 (tier/reconcile.ts). Absent when no RevenueCat secret API key is
  // configured, and a merge then behaves exactly as it did before.
  reconcileAccount?: (accountId: string) => void;
};

export function mountAccountRoutes(r: Hono<V1Env>, auth: MiddlewareHandler<V1Env>, deps: AccountDeps): void {
  // api.md §3.7: a self-hosted server has one operator, one ad_ token and no
  // accounts to sign in to. The routes are mounted purely to refuse, and with
  // 501 rather than 404 so a client can tell "this server does not do sign-in"
  // apart from "you typed the path wrong".
  if (deps.mode === "selfhosted") {
    const refuse = (path: string) => r.post(path, (c) => c.json({ error: "not supported in selfhosted mode" }, 501));
    refuse("/v1/account/link");
    refuse("/v1/account/merge");
    refuse("/v1/account/switch");
    refuse("/v1/account/join-token");
    r.delete("/v1/account", (c) => c.json({ error: "not supported in selfhosted mode" }, 501));
    r.get("/v1/account/identities", (c) => c.json({ error: "not supported in selfhosted mode" }, 501));
    r.delete("/v1/account/identities/:id", (c) => c.json({ error: "not supported in selfhosted mode" }, 501));
    return;
  }

  r.use("/v1/account/link", auth);
  r.use("/v1/account/merge", auth);
  r.use("/v1/account/switch", auth);
  r.use("/v1/account/join-token", auth);
  r.use("/v1/account", auth);
  r.use("/v1/account/identities", auth);
  r.use("/v1/account/identities/*", auth);

  r.get("/v1/account/identities", (c) => c.json(listIdentities(deps.db, deps.identities, c.get("account").accountId, c.req.header("X-Identity-Token"))));

  r.delete("/v1/account/identities/:id", async (c) => {
    // A missing body is a missing identity_token, which the contract answers
    // with 401, so an empty request is not a 400.
    let body: unknown;
    try { body = deleteBody(await textBody(c.req.raw)); } catch { return c.json({ error: "invalid request" }, 400); }
    const parsed = removeSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);
    const identityToken = parsed.data.identity_token;
    const result = await removeIdentity(deps.db, deps.clock, deps.identities, deps.revoke, c.get("account").accountId, identityToken, c.req.param("id"));
    return result.status === 204 ? c.body(null, 204) : c.json(result.body, result.status);
  });

  r.post("/v1/account/link", async (c) => {
    let body: unknown;
    try { body = await jsonBody(c.req.raw); } catch { return c.json({ error: "invalid request" }, 400); }
    const parsed = linkSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);
    const intent = parsed.data.intent ?? "sign_in";
    const proof = intent === "link" && typeof parsed.data.proof_token === "string" ? parsed.data.proof_token : undefined;
    const result = linkIdentity(deps.db, deps.clock, deps.identities, c.get("account").accountId, parsed.data.identity_token, intent, proof);
    return c.json(result.body, result.status);
  });

  r.post("/v1/account/merge", async (c) => {
    let body: unknown;
    try { body = await jsonBody(c.req.raw); } catch { return c.json({ error: "invalid request" }, 400); }
    const parsed = destinationSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);
    const result = mergeAccounts(deps.db, deps.clock, deps.identities, c.get("account").accountId, parsed.data.identity_token, parsed.data.into_account);
    // The surviving account now holds billing ids it did not hold a moment
    // ago, and a lost webhook for any of them is exactly what the sweep is
    // for. It reads over the network, so it runs after the answer goes out.
    if (result.status === 200) deps.reconcileAccount?.(result.body.account_id);
    return c.json(result.body, result.status);
  });

  r.post("/v1/account/switch", async (c) => {
    let body: unknown;
    try { body = await jsonBody(c.req.raw); } catch { return c.json({ error: "invalid request" }, 400); }
    const parsed = destinationSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);
    const result = switchAccount(deps.db, deps.identities, c.get("account").accountId, parsed.data.identity_token, parsed.data.into_account);
    return c.json(result.body, result.status);
  });

  // No body and nothing to parse. Any device on the account may call it, the
  // same way any device may delete a topic, so the dv_ the middleware already
  // checked is the whole authorisation.
  r.post("/v1/account/join-token", (c) => c.json({ join_token: mintJoinToken(deps.db, c.get("account").accountId) }));

  r.delete("/v1/account", async (c) => {
    // No body at all is the normal call for an account nobody has signed in to,
    // so an empty request is read as "no identity token" rather than refused.
    let body: unknown;
    try { body = deleteBody(await textBody(c.req.raw)); } catch { return c.json({ error: "invalid request" }, 400); }
    const parsed = deleteSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);
    const identityToken = parsed.data.identity_token;
    const result = await deleteAccountRequest(deps.db, deps.identities, deps.revoke, c.get("account").accountId, identityToken);
    return result.status === 204 ? c.body(null, 204) : c.json(result.body, result.status);
  });
}
