# Crit Alarm Server: API Contract

**Version:** 1.29.0
**Status:** draft, 2026-09-23. Lives in `critalarm-server/docs/api.md`. The app's client code and tests pin to this file. Changes here are versioned changes.

**1.29.0** adds five things, all additive. First, `GET /v1/info` may carry `features`, a list of what the server does beyond 1.28.0 (§3.4). Second, `X-Actions` and JSON `actions` are stored and returned as `actions` on the message object, up to 3 `view` or `http` buttons, never failing a publish and never acknowledging (§1.3). Third, a topic may carry a heartbeat: a job pings `/v1/ping/{topic}` with a topic token, and a late ping publishes priority 5 to the topic through the normal path (§3.10). Fourth, a device may ask the relay to watch its self-hosted server and ring it, through the relay's own incident engine, when the server stops answering (§4.6). Fifth, the relay keeps delivery receipts for alarms on `hosted` accounts (§4.7). A message the server made carries `source` (§1.6). The operator gets `critalarm counts` (§4.4). No route, field or status that exists changes meaning. An app built before 1.29.0 sends nothing new, ignores `features`, `actions` and `source`, and behaves as before.

**1.28.0** closes a way in to a signed-in account and lets a person see and manage how they sign in (§3.7, §1.8). Four changes. First, `POST /v1/account/link` with `intent: "link"` on an account that already holds an identity needs `proof_token`, a live session of an identity already on that account, and answers `409 {"error":"proof required"}` without one. Until now the device token alone was enough, so anyone holding an unlocked handset could add their own Apple or Google identity to its account. Second, `GET /v1/account/identities` lists the ways to sign in that the device's account holds. Third, `DELETE /v1/account/identities/{identity_id}` removes one, never the last. Fourth, in `hosted` mode a publish to a topic whose account has no device left answers `410` `41001` and opens no incident, where it used to answer `200` and ring nobody. An app built before 1.28.0 can no longer add a second provider and shows its ordinary failure message. Signing in, merging, switching and deleting are unchanged.

**1.27.0** adds `topic` to the iOS alarm push (§5.1): the topic's name, the same string the alert body already shows on a `relay_content: none` push. The iPhone app reads it to pick the topic's own ring timers and its critical switch for the local alarm chain. Without it the chain fell back to the default timers and could not see a topic whose critical switch is off. Nothing else changes, and an app that ignores the key behaves as before.

**1.26.0** writes down the fixes from the 2026-10-31 audit that a client can see. Four changes. First, `POST /v1/topics/{name}/send` (§3.5) and `POST /v1/test` (§3.3) count against the publish limit of §1.8, in the same window as `POST /{topic}`, and answer `429` `42901` over it. Second, `POST /relay/v1/devices` (§4.2) without a bearer, the call that creates an anonymous account, is limited to 20 per rolling 60 seconds and 200 per UTC day per client address, and answers `429` `42901` over either. A call with a `dv_` or an `aj_` is not counted. Third, an error the server did not expect answers `500 {"error":"internal error"}` as JSON, where it used to answer plain text. Fourth, every response carries `X-Content-Type-Options: nosniff`, and a server whose `BASE_URL` starts with `https://` also sends `Strict-Transport-Security: max-age=31536000`. No route or field is added. An app that already retries a `429` with backoff needs no change.

**1.25.0** adds a third device platform, `macos`, for the Crit Alarm app on the Mac (§4.2). A Mac registers like an iPhone: its alarm token is kind `apns` and its alarm pushes are the iOS alert of §5.1, sent to the same bundle id. A Mac holds no Live Activity tokens, and `POST /tokens` with `la_start` or `la_update` from a Mac answers `400 {"error":"invalid request"}`. A Mac also gets the state kinds (`ack`, `close`, `expire`) as a background push (§5.1), because nothing else tells a running Mac app to stop ringing when the incident is handled on another device. A Mac counts against `caps.devices` like any device, can enrol in the weekly check (§4.5, sent as the APNs check of §5.4), and may send `platform: "macos"` with a cancel answer (§3.9). No route is added. A server built before 1.25.0 refuses `platform: "macos"` with `400 {"error":"invalid request"}`. `version` in `GET /v1/info` (§3.4) is the server binary's version, not this contract's, so a Mac app cannot tell an old server in advance: it treats that `400` on registration as "this server is too old for the Mac app" and says so.

**1.24.0** closes a gap in `caps.p4_daily`. A priority-5 message on a topic whose `critical` switch is off opens no incident and goes out as the same heads-up push as a priority 4, but until now only priority 4 counted against the cap, so a server could send heads-ups without limit at priority 5. From this version both count. On a `relay` or `hosted` server, a priority-5 publish to a topic with the switch off counts like a priority-4 publish, and over the cap it answers `429 {"error":"cap","cap":"p4_daily"}` and is neither stored nor sent (§1.7). On the relay, a `p5` push with no `incident_id` counts like a `p4`: it goes only to the subscribed accounts still under their cap, charges each of them one, and answers `429` only when every subscribed account is at its cap (§4.1). §4.2 says which pushes count. An alarm never counts: priority 5 on a topic with the switch on, and every push that carries an `incident_id`, stay uncapped. No route or field is added. A self-hosted server that sent more heads-ups at priority 5 than the cap allows now gets `429` past it, and its phones stop getting them for the rest of the UTC day.

**1.23.0** adds one route, `POST /v1/account/cancel-reason` (§3.9), for the answer to "What made you cancel?". The app calls it when a person whose `hosted` tier will not renew taps a reason, and once more if they write a few words. It is an authenticated write that creates no alert. It takes `reason`, an optional `text` of 500 characters at most, `app_version` and `platform`, and no key: the server keeps at most one answer per account in any rolling 30 days, and every later call in that window is a repeat of it. A repeat never changes the reason, the version or the platform, may fill an empty text once, and never replaces text. Every accepted call answers `204`. Only an account that is on `hosted` now, or was ever moved to it, may send. Only `hosted` takes the route: `selfhosted` and `relay` answer `501` before any credential is checked, an exception to the rule at the top of §3. An answer is kept for 365 days, deleted with the account and its tombstones, and read by the operator with `critalarm cancel-answers` (§4.4). Nothing that exists changed. The route's body limit, 8192 bytes, joins the table in §1.8. An app built for 1.22.0 never calls the route.

**1.22.0** writes down what the fixes from the 2026-10-20 security audit changed on the wire. Five changes. First, every relay key needs `topic` on every push, a key issued before 1.20.0 included, and a push without it answers `400 {"error":"invalid request"}` (§4.1). Second, a priority-4 publish on a `relay` or `hosted` server over the account's `caps.p4_daily` answers `429 {"error":"cap","cap":"p4_daily"}` and is neither stored nor sent (§1.7), and a relayed `p4` goes only to the accounts still under their cap (§4.1). Third, every route reads its body up to a limit and stops there (§1.8). The publish routes answer `413` for a body, a `?m=` message, a title, tags or a click URL over 4096 bytes, and the JSON routes answer `400 {"error":"invalid request"}` for a body over their limit. Fourth, the client address the rate limits count is the socket peer unless the server setting `behind-proxy` names who may report it, and an IPv6 client counts by its /64 (§1.8). Fifth, the sign-in surface joins a provider to an existing identity by email only when that provider says the address is verified, for Apple as well as Google (§3.7). No route or field is added. A server built for 1.20.0 or later already sends `topic` on every push and sees no change. A server built before 1.20.0 sends none, and its pushes now answer `400` until it is upgraded.

**1.21.0** stops a stranger from working out the hash a phone listens on, for topics on a self-hosted server. Until now the hash was `sha256(base_url + "/" + topic)`, and both parts are known or easy to guess: `base_url` is in the open `GET /v1/info`, and topic names like `prod` are common. Any device registered with the relay may subscribe to any hash (§4.2), so a stranger could subscribe a phone of their own to another server's topic and learn when it fires, and read the title and body when that server runs `relay_content: full`. From this version a `selfhosted` server gives every topic a `relay_name`, 32 random bytes, and returns it on the topic object, which only a management credential can read (§3.1). The app makes the hash from `relay_name` in place of the name when a topic has one. The server pushes that hash and sends `relay_name` in the push's `topic` field (§4.1), so the relay's check from 1.20.0 works unchanged and the relay no longer sees the topic's name on that push. A server in `relay` or `hosted` mode returns no `relay_name` and nothing changes there: it finds devices by account as well as by hash, so a guessed hash reaches nobody. Everything is additive. An app built before this version ignores the new field and keeps subscribing to the hash made from the name. A self-hosted server keeps pushing that hash too, as a second push, until its owner turns it off (`relay-plain-hash`, §4.1). The relay needs no change.

**1.20.0** lets a self-hosted server get a relay key without a secret from the relay's operator, and ties every relay key to one server. Three changes, all in §4.1 and the new §3.8. First, registration carries a `challenge`. The relay calls the server back at its `base_url` and issues a key only when the server answers with the same value, so a key is proof that its holder answers at that `base_url`. Second, a push carries `topic`, the topic's name. The relay works out `sha256(base_url + "/" + topic)` from the `base_url` the key was registered with and refuses a push whose `topic_hash` is anything else, so a key can only ring subscribers of its own server's topics. Until now any key holder could push any hash it could compute, which is why registration was closed to strangers. Third, a server answers `GET /v1/relay-challenge/{challenge}` (§3.8). The relay now sees a topic's name while it checks a push. It does not store it, log it or send it on. The app is untouched: it sends and receives nothing new. A server built for 1.19.0 that holds a key from before this version keeps pushing as it did. 1.22.0 drops that exemption: every key needs `topic`, so such a server has to be upgraded to keep pushing. A server built for 1.19.0 that asks for a new key without the operator's secret is refused with `400`, because it sends no `challenge`.

**1.19.0** moves the weekly check from the `pro` pack to the Hosted tier. A device is sent checks only while its account's tier is `hosted` (§4.5). `free` does not get them, and neither does `relay`, which has the same caps as `hosted` but is not the Hosted plan. Hosted and the `pro` pack are separate and neither includes the other, so holding `pro` no longer gets a device a check and a Hosted account needs no pack for one. `PUT .../check` with `"enabled":true` on any other tier answers `403 {"error":"tier","tier":"hosted"}`, a new error (§1.8), where 1.18.0 answered `{"error":"pack","pack":"pro"}`. The `reason` value `"pack"` becomes `"tier"` in both places it appeared: on `GET .../check` beside `"state":"off"`, and on a round that closed as `skipped`. A phone on a self-hosted server cannot get the weekly check, because no plan is sold there. Packs are untouched: `packs`, `GET /relay/v1/packs`, `POST /relay/v1/packs/refresh` and the `pack` error stay as they were, and no route in this version answers the `pack` error. This version changes what 1.18.0 said and adds no route and no field. An app built for 1.18.0 meets a `403` with no `pack` field and a `reason` it does not know. It reads the first as a switch that failed and the second as no reason, so it shows the check as off and never as working.

**1.18.0** adds packs and a weekly delivery check. A pack is an add-on an account holds beside its tier, and the only one is `pro`. `packs` appears on every registration response and on `GET /relay/v1/packs`, and `POST /relay/v1/packs/refresh` asks the relay to read the store again and says whether it could (§4.2). A relay that reads the store now works out the tier and the packs together from one read of the customer's active entitlements, and a webhook event only triggers that read. A relay that does not read the store applies events to the tier as before and gives no pack for a purchase (§4.3). The weekly check is a push that shows nothing: the relay sends it to a device that asked for it, the app answers with a receipt, and the relay reports whether the last rounds were answered (§4.5, §5.4). An answered check shows that a push reached the holder of the device's credential. It does not show that an alarm would ring. Everything is additive on the wire. A client that knows none of it sees one new field on a registration response and nothing else. No route lets an app create an alert, and a check shows nothing on the phone.

**1.17.0** fixes what `since` on `GET /v1/incidents` means. 1.16.0 compared it against `opened_at`, so a client that held an incident as open never heard that it was acked, closed or expired unless the push for that change reached it. Every incident now carries `updated_at` (§3.2), the server bumps it on open, every new message, ack, close, expire and reopen, and `since` compares against it. A client keeps the newest `updated_at` it holds and merges whatever comes back. The retention window (§4.2) still hides rows by `opened_at`.

**1.16.0** is about what happens after the alarm rings and how long the server keeps what it rang about. Four changes. First, the Android push learns the three state kinds `ack`, `close` and `expire` (§4.1, §5.2): until now only the iOS Live Activity heard them, so a second Android phone on the same account rang on until somebody touched it. Second, every alarm push carries `ring_until` (§5.1, §5.2), the epoch second after which the phone must not ring for that incident on its own; the app needs it to re-arm a silenced alarm locally without a network call. Third, `GET /v1/incidents` accepts `since` (§3.2), so a client that keeps its own copy can ask for what is new. Fourth, `history_days` stops being a display hint and becomes retention (§4.2): a hosted or relay server deletes incidents and messages older than the account's window and never returns them, and `history_incidents` goes away. A self-hosted server is not sent a tier and deletes nothing, as before.

**1.15.0** gives every topic token a name (§3.1). A token was only ever identified by its `token_id`, so a client listing a topic's tokens had nothing to show but `tok_` strings, which say nothing about what the token is for and read close enough to a `tk_` value that people try to publish with one. `POST /v1/topics` takes `token_name`, `POST /v1/topics/{name}/tokens` takes `name`, the listing returns `name`, and `PATCH /v1/topics/{name}/tokens/{token_id}` renames one. All of it is optional on the way in: a request that omits a name gets a server-assigned `Token N`, so every existing client keeps working untouched and every token has a name to show.

**1.14.0** does two things for accounts. `POST /v1/account/join-token` mints a fresh `aj_` for the account a device already belongs to (§3.7). Until now `aj_` was minted once, when the account was created, so every account made before 1.11.0 holds none and an account whose token was lost had no way back to one. Minting on demand also means the value exists only while somebody is looking at the screen that shows it. Second, one account may now hold more than one sign-in identity, so the same person can use Sign in with Apple on an iPhone and Google on an Android phone and land on the same account (§3.7). `POST /v1/account/link` takes an `intent` field: `sign_in` is what every existing client already sends by leaving it out, and behaves exactly as it did; `link` adds an identity to the account this device already has. The app has to say which it meant, because the server cannot tell a person adding their second provider from a second person signing in on a borrowed handset.

**1.13.0** adds account deletion (§3.7). `DELETE /v1/account` erases this device's account and everything under it: devices, push tokens, topics, their tokens, messages, incidents, the sign-in identity and its sessions. An account with no identity is deleted on `dv_` alone; one with an identity needs the identity too. An `open` incident blocks it. The operator has the same erase on the command line, `critalarm account delete` (§4.4). Apple and Google both require in-app deletion once an app has sign-in.

**1.12.0** adds sign-in (§3.7). An account already exists before anyone signs in, so signing in attaches a human identity to an account rather than creating one. Three routes: `POST /v1/account/link`, `POST /v1/account/merge` and `POST /v1/account/switch`. Identities are Sign in with Apple and Google; there is no email or password on any tier. Sign-out needs no route, because `DELETE /relay/v1/devices/{device_id}` plus a fresh registration is exactly what it is. `app_user_id` on the RevenueCat webhook stops being the `account_id` and becomes a lookup, so one account can hold more than one subscription and a webhook arriving after a merge still lands on the surviving account (§4.3). Sign-in replaces the support path for a lost token (§4.2).

**1.11.0** adds `aj_`, the account join token, so a second handset can attach itself to an account it can already see (§4.1, §4.2), and `DELETE /relay/v1/devices/{device_id}`, so a device can be released from one (§4.2). `caps.devices` on `free` goes from 1 to 5, the same as every other tier. The iOS row of the device storage table splits in two, because one iCloud-synced Keychain item holding both the account and the device identity makes an iPad restore an iPhone's `device_id`, which puts two handsets on one device row where each overwrites the other's push token. `mode` becomes a setting rather than something the server infers, and a self-hosted server is now promised in writing to have no caps, no tiers and no billing, permanently.

**1.10.0** adds `GET /v1/topics/{name}/tokens`, so a client can see which tokens a topic has (§3.1). `DELETE /v1/topics/{name}/tokens/{token_id}` has existed since 1.5.0 and is keyed on a `token_id`, but nothing ever handed one out except topic creation and `POST .../tokens`, both of which return it once. A client that did not write it down at that moment could never revoke anything. The listing returns `token_id` and `created_at` only. The server stores a SHA-256 hash of each token and not the token, so it cannot return a token value here even if it wanted to, and a token is still shown exactly once, when it is made.

**1.9.0** writes down what `limit` on `GET /v1/incidents` does (§3.2). It defaults to 20 when the parameter is absent and its maximum is 200; ask for more and the server gives you 200. The default was already the server's behaviour and was never documented, so a client that left the parameter off got 20 rows while believing it had asked for everything. There is no paging in v1, so 200 is the most incidents a client can read in one call.

**1.8.0** fixes a contradiction in the `critical_topics` cap. The prose said the cap counts topics with the critical switch on; the enforcement table said a subscription counted against it once it was the account's n+1th distinct topic. The server implemented the table, so a device hit "critical topics limit reached" on its third ordinary topic. Subscribing does not change how many critical topics an account owns, so subscribe is no longer a cap point. `POST /relay/v1/devices/{id}/subscriptions` no longer answers 429.

**1.7.0** adds `"content-available": 1` to the iOS payload on a critical topic (§5.1). Without it iOS never wakes the app, and the app is the only thing that schedules the alarm, so the phone played a sound and never rang. Additive: no field changed or went away, and Android is untouched.

**1.6.0** drops Apple Critical Alerts. Apple turned the entitlement down, so every iOS alert now carries `"interruption-level": "time-sensitive"` and a plain `alarm.caf` sound (§5.1). This is a wire change: the server used to send a critical payload, and APNs was rejecting it. Nothing else moved. The priority ladder, the per-topic `critical` switch, incidents, and `caps.critical_topics` all behave exactly as they did in 1.5.0.

**1.5.0** is what a route by route audit of a running server turned up. Creating a topic that already exists answers `409` instead of crashing, and topic creation now returns a `token_id` so the token it hands you can be revoked (§3.1). `caps.critical_topics` says where it is counted and enforced (§4.2). The rest is documentation catching up with behaviour that was already correct: the relay `kind` enum gains `p5` (§4.1), `GET /v1/health` is written down (§3.6), §1.6 lists `click` and `markdown`, and §1.8, §2 and §3 name the error bodies, the rate limit and the `since` rules the server already applies.

**1.4.0** closes the two gaps the wiring pass found, gives caps real per-tier numbers, and adds one route for the dashboard. Poll now accepts the management credential, so the app can read priority 1 to 3 history without holding a topic token (§2). Re-registering a device that kept its `device_id` but lost its `dv_` token no longer locks it out (§4.2). `caps` gains `history_incidents` and `history_days` (§4.2). `POST /v1/topics/{name}/send` lets a dashboard publish without ever holding a `tk_` (§3.5). The Android half of the identity storage rule is corrected: Keystore with auto-backup on does not work (§4.2).

**1.3.0** adds `GET /relay/v1/internal/stats`, an internal counter read for the relay operator. Nothing public changed. §4.4 defines it.

**1.2.0** gives a device a list of push tokens instead of one. iOS Live Activities need two extra tokens per device: a push-to-start token and one update token per running activity. §4.2 gains `POST` and `DELETE /relay/v1/devices/{device_id}/tokens`, and §5.3 defines the Live Activity APNs payloads. `push_token` on registration and on `PATCH` still works and still means the alarm token.

**1.1.0** reconciles §3, §4.2 and §4.3 with `planning/research/identity.md` and PRD §6.7 and §6.9: device registration now issues a device token and returns an account id, `/v1/` authorization is scoped by server mode, and caps are counted per account instead of per device. Tier names are unchanged.

Two surfaces:

1. **ntfy-compatible publish + poll.** Copied from ntfy's docs, subset only. Anything ntfy accepts that is not listed here is accepted and ignored, never rejected.
2. **Crit Alarm API** under `/v1/`. Everything ntfy does not have: topics, tokens, incidents, ack.

Base URL is the server's `base-url` config. All examples use `https://alerts.example.com`.

---

## 1. Publish (ntfy-compatible)

### 1.1 Endpoint

```
POST /{topic}
PUT  /{topic}
```

Body is the message text. Empty body publishes the message `triggered`, as ntfy does.

Topic names: `[-_A-Za-z0-9]{1,64}`. Anything else → `400`.

### 1.2 Auth

Required. No public topics. Any one of:

```
Authorization: Bearer tk_xxxxxxxxxxxx
Authorization: Basic base64(anything:tk_xxxxxxxxxxxx)
?auth=<base64 of "Bearer tk_xxxxxxxxxxxx">      (ntfy's query-param form, for tools that cannot set headers)
```

Token must belong to `{topic}`. Wrong or missing → `401 {"code":40101,"http":401,"error":"unauthorized"}`.

### 1.3 Headers accepted

Header names are case-insensitive. Each has ntfy's aliases.

| Header | Aliases | Type | Default | Used for |
|---|---|---|---|---|
| `X-Title` | `Title`, `ti`, `t` | string | topic name | notification title |
| `X-Priority` | `Priority`, `prio`, `p` | `1`-`5` or `min`,`low`,`default`,`high`,`urgent`,`max` | `3` | delivery class; `5` opens an incident on a critical topic |
| `X-Tags` | `Tags`, `tag`, `ta` | comma list | - | stored, shown in app; emoji shortcodes rendered like ntfy |
| `X-Click` | `Click` | URL | - | opened on tap |
| `X-Markdown` | `Markdown`, `md` | `true`/`1`/`yes` | off | body rendered as markdown in app |
| `X-Actions` | `Actions`, `Action` | action list | none | buttons shown on the message in the app (below) |

Priority name → number: `min`=1, `low`=2, `default`=3, `high`=4, `urgent`=5, `max`=5.

Also accepted via query string with the same short names: `?t=`, `?p=`, `?ta=`, `?m=` (message).

**Action buttons.** A publish may carry up to 3 actions, in ntfy's short form in the header or
as a JSON array in `actions` (§1.5):

```
X-Actions: view, Open dashboard, https://critalarm.app/status; http, Restart backup, https://critalarm.app/hooks/restart, method=POST, headers.X-Key=abc, body={"job":"nightly"}
```

```
"actions": [
  { "action":"view", "label":"Open dashboard", "url":"https://critalarm.app/status" },
  { "action":"http", "label":"Restart backup", "url":"https://critalarm.app/hooks/restart",
    "method":"POST", "headers":{ "X-Key":"abc" }, "body":"{\"job\":\"nightly\"}" }
]
```

Actions are separated by `;` and fields by `,`. The header also takes ntfy's long form, where
every field is written `key=value` (`action=view, label=Open dashboard, url=...`), and a value
that holds a comma or a semicolon may be quoted with `"` or `'`, as ntfy reads them.

| Field | Applies to | Rule |
|---|---|---|
| `action` | both | `view` or `http`. Any other kind is dropped |
| `label` | both | required. Trimmed, then cut to 40 characters |
| `url` | both | required, at most 2048 bytes. `view`: scheme `https` or `http`. `http`: scheme `https` only |
| `method` | `http` | `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. Default `POST` |
| `headers` | `http` | at most 10. Names of letters, digits and `-`, values at most 1024 bytes |
| `body` | `http` | a string, at most 2048 bytes |

**An action never fails the publish.** A malformed action, an action over a limit, a fourth
action and a kind the server does not take are dropped, and the rest of the publish goes on as
it would without them. A header that cannot be read at all is dropped whole. The header value
may be at most 4096 bytes, and a longer one is dropped whole, never answered with `413`.
ntfy options this server does not take (`clear`, `intent`, `extras` and any other) are dropped
from the action, which is kept.

**An action never acknowledges and never closes an incident.** An `http` action whose `url` has
the same scheme, host and port as this server's `base_url` is dropped. The app runs an action
only when the person taps it. It sends exactly the method, headers and body the action holds,
and never adds a credential, a cookie or a device token of its own. Running an action changes
no incident state on any server.

**What is stored and returned.** The actions kept are stored with the message and returned in
`actions` on the message object, wherever a message object appears: the publish response
(§1.6), the poll (§2) and an incident's `messages` (§3.2). A message without actions has no
`actions` field. `headers` and `body` are returned as stored to anyone who can read the
message, which is the topic's token holders and the account's management credential. They are
never written to a log and never put in a push (§5), whatever `relay_content` says.

### 1.4 Headers accepted and ignored (v1)

`X-Attach`, `X-Filename`, `X-Icon`, `X-Email`, `X-Call`, `X-Delay`/`At`/`In`, `X-Template`, `X-Cache`, `X-Firebase`, `X-UnifiedPush`. Accepting them keeps existing ntfy integrations from erroring. Returning `200` for a delayed message that is not actually delayed is wrong, so `X-Delay` specifically returns `400 {"error":"scheduled delivery not supported"}`.

### 1.5 JSON publish

```
POST /
Content-Type: application/json
Authorization: Bearer tk_...

{
  "topic":    "prod",          // required
  "message":  "db01 is down",  // optional, default "triggered"
  "title":    "Uptime Kuma",   // optional
  "priority": 5,               // optional, 1-5, default 3
  "tags":     ["warning"],     // optional
  "click":    "https://...",   // optional
  "markdown": false            // optional
}
```

Unknown fields ignored. `actions` is taken as described in §1.3 and is no longer ignored. `attach`, `email` and `call` stay accepted and ignored, and `delay` still answers `400`.

`POST /v1/topics/{name}/send` (§3.5) does not take `actions` in this version. An `actions` field there is ignored, as any unknown field is.

### 1.6 Response

```
200 OK
Content-Type: application/json

{
  "id":       "m_7f3k2p9q",
  "time":     1757462400,
  "expires":  1757505600,
  "event":    "message",
  "topic":    "prod",
  "title":    "Uptime Kuma",
  "message":  "db01 is down",
  "priority": 5,
  "tags":     ["warning"],
  "click":    "https://...",      // present only when the publish set it
  "markdown": true,               // present only when the publish set it
  "incident_id": "inc_9a8b7c",    // Crit Alarm extension. present only when an incident was opened or joined
  "actions": [ { "action":"view", "label":"Open dashboard", "url":"https://critalarm.app/status" } ],
                                  // present only when an action was kept (§1.3)
  "source": "heartbeat"           // Crit Alarm extension. present only on a message the server made (§3.10, §4.6)
}
```

Field set and order match ntfy's message object so ntfy client libraries parse it unchanged. `incident_id` is additive. `actions` uses ntfy's field name and shape. `source` is additive, like `incident_id`: `heartbeat` for a late heartbeat (§3.10), `watchdog` for a server that stopped answering (§4.6).

**Ids are opaque.** Every id is a prefix and a UUID: `m_`, `inc_`, `tok_`, `acc_`, `top_`, and the credential prefixes `tk_`, `dv_`, `ad_`, `rk_`. The short ids in these examples are for readability. Do not size a column, a buffer, or a regex to them; treat an id as a string of unbounded length.

### 1.7 Behaviour by priority

| Priority | Topic `critical` | Result |
|---|---|---|
| 5 | on | Incident opened (or joined if one is open). Repeat loop starts. `incident_id` returned. |
| 5 | off | Stored. Forwarded as Time-Sensitive / high. No incident. |
| 4 | - | Stored. Forwarded as Time-Sensitive / high. |
| 1-3 | - | Stored. App polls. Not forwarded to relay. |

**A heads-up is capped on a `relay` or `hosted` server.** A heads-up is a priority-4 publish, or a priority-5 publish to a topic whose `critical` switch is off: the two rows above that are forwarded without an incident. Every heads-up, through any publish route (§1.1, §1.5, §3.5), counts against `caps.p4_daily` (§4.2) of the account that owns the topic, for the current UTC day. A heads-up over the cap answers `429 {"error":"cap","cap":"p4_daily"}` and is neither stored nor sent. A `selfhosted` server counts nothing. Priorities 1 to 3, and priority 5 on a topic with the switch on, are never capped.

### 1.8 Errors

ntfy's shape:

```
{"code":40101,"http":401,"error":"unauthorized"}
{"code":40001,"http":400,"error":"invalid topic name"}
{"code":40901,"http":409,"error":"topic already exists"}
{"code":41301,"http":413,"error":"message too large"}      // body, ?m=, title, tags or click > 4096 bytes
{"code":42901,"http":429,"error":"rate limited"}
{"code":41001,"http":410,"error":"account is gone"}        // hosted mode only, see below
```

**A topic nobody can hear.** In `hosted` mode, a publish to a topic whose account has no device answers `410` `41001`. No message is stored and no incident opens. Publishing authenticates on the topic token alone, so before 1.28.0 a topic whose last device had left its account kept answering `200` and woke nobody. The tokens are not revoked: the moment a device is on the account again, by signing in or by a join code, the same token publishes as before. `selfhosted` and `relay` modes never answer this, because a self-hosted server holds no devices to count. The poll routes (§2) are unaffected.

Publishing is rate limited to **30 requests per 60 seconds per IP**. Over that returns `42901`. The window is a rolling 60 seconds, not a clock minute. `POST /v1/topics/{name}/send` (§3.5) and `POST /v1/test` (§3.3) count in the same window, so 30 calls across all three publish routes is the limit. A heartbeat ping (§3.10) has its own limit and does not count in this window.

**Which IP.** The address a rate limit counts is the one that opened the connection, unless the server setting `behind-proxy` (`BEHIND_PROXY`) says who may report the client's address instead:

| Value | Client address |
|---|---|
| unset, `false`, `off`, `0` | the socket peer. The default. |
| `cloudflare` | `CF-Connecting-IP`. Right only when the server accepts connections from Cloudflare alone. |
| `1` to `10` | that many proxies of the operator's own append to `X-Forwarded-For`, and the client is that many entries from the right. |

A reported value that is not an IP address falls back to the socket peer. `X-Real-IP` and the left-most `X-Forwarded-For` entry are never read. `true`, which earlier servers took, is read as `cloudflare` and logged as a warning. Any other value stops the server at startup. An IPv6 client is counted by its /64 and an IPv4-mapped IPv6 address as its IPv4. The same address is what the relay registration limits count (§4.1).

**Body limits.** A server reads a request body up to the route's limit and stops there. A `Content-Length` over the limit is refused without reading the body.

| Route | Limit | Over the limit |
|---|---|---|
| `POST /`, `POST`/`PUT /{topic}` (§1) | 4096 bytes. `?m=`, the title, the tags and the click URL are held to 4096 bytes each too | `413` `41301` |
| `GET`/`POST /v1/ping/{topic}` (§3.10) | 4096 bytes | `413` `41301` |
| `POST /v1/topics/{name}/send` (§3.5) | 64 KiB, and 4096 bytes of `message` | `413` `41301` |
| `POST /relay/v1/push` (§4.1) | 64 KiB | `400 {"error":"invalid request"}` |
| `POST /relay/v1/servers` (§4.1) | 4096 bytes | `400 {"error":"invalid request"}` |
| `POST /webhooks/revenuecat` (§4.3) | 256 KiB, read only after the secret matched | `400 {"error":"invalid request"}` |
| `POST /relay/v1/devices/{device_id}/checks/{check_id}/receipt` (§4.5) | 16 KiB | read as a receipt with no notes |
| `POST /relay/v1/devices/{device_id}/alarms/{incident_id}/receipt` (§4.7) | 16 KiB | read as a receipt with no `at` |
| `/api/auth/*`, the sign-in surface (§3.7) | 16 KiB | `400 {"error":"invalid request"}` |
| `POST /v1/account/cancel-reason` (§3.9) | 8192 bytes, checked after the credential, the request limit and the tier | `413 {"error":"request too large"}` |
| every other route that takes a JSON body | 16 KiB | `400 {"error":"invalid request"}` |

`X-Actions` is held to 4096 bytes like the title, the tags and the click URL, and a longer one is dropped (§1.3) where those answer `413`.

Errors outside ntfy's shape carry a plain `{"error":"..."}` and no numeric code. The ones a client will meet:

| Body | When |
|---|---|
| `{"error":"invalid priority"}` | priority outside 1-5 or an unknown name |
| `{"error":"invalid request"}` | a malformed body, a body over the route's limit (above), or an unknown enum value in a query filter |
| `{"error":"incident state conflict"}` | `409` from ack or close against the wrong state (§3.2) |
| `{"error":"scheduled delivery not supported"}` | `X-Delay`, `At`, `In`, or JSON `delay` (§1.4) |
| `{"error":"streaming not supported"}` | `501` from `/json` without `poll=1`, `/sse`, `/ws`, `/raw` (§2) |
| `{"error":"not found"}` | `404`, including a row owned by another account |
| `{"error":"cap","cap":"..."}` | `429` from a cap (§4.2) |
| `{"error":"pack","pack":"..."}` | `403` from a route that needs a pack the account does not hold (§4.2). No route answers it in 1.19.0 |
| `{"error":"tier","tier":"..."}` | `403` from a route that needs a tier the account is not on. `tier` names the tier the route needs (§4.5, §4.7) |
| `{"error":"invalid base_url"}` | `400` from relay registration, or from a watchdog enrolment (§4.6), when `base_url` breaks the rules in §4.1 |
| `{"error":"server not registered"}` | `422` from a watchdog enrolment whose `base_url` holds no live relay key (§4.6) |
| `{"error":"server not answering"}` | `422` from a watchdog enrolment whose first check failed (§4.6) |
| `{"error":"no heartbeat"}` | `404` from a ping to a topic with no heartbeat (§3.10) |
| `{"error":"challenge failed"}` | `422` from relay registration when the relay could not confirm the challenge at `base_url` (§4.1) |
| `{"error":"registration closed"}` | `403` from relay registration when the relay's operator has closed it (§4.1) |
| `{"error":"topic mismatch"}` | `403` from a relay push whose `topic_hash` is not the hash of `topic` under the key's `base_url` (§4.1) |
| `{"error":"invalid reason"}`, `{"error":"text too long"}`, `{"error":"request too large"}` | `400` or `413` from the cancel reason route (§3.9) |
| `{"error":"internal error"}` | `500` from a fault the server did not expect. Safe to retry with backoff |

---

## 2. Poll (ntfy-compatible)

```
GET /{topic}/json?poll=1[&since=<message id | unix ts | duration like 10m | all>]
Authorization: Bearer tk_...     # a publish token for this topic
Authorization: Bearer ad_...     # or the management credential, selfhosted
Authorization: Bearer dv_...     # or the management credential, relay and hosted
```

Returns newline-delimited JSON, one message object per line (shape as §1.6), oldest first. `since` omitted = last 12 hours. `poll=1` is required; streaming (`/json` without `poll`, `/sse`, `/ws`, `/raw`) is **not supported in v1** and returns `501`.

A message object may carry `actions` (§1.3) and `source` (§1.6).

The app uses this for priority 1 to 3 history and for filling gaps after reconnect.

**On a `relay` or `hosted` server this route never returns a message older than the account's `history_days` (§4.2).** `since=all` means everything inside that window. A `selfhosted` server has no window and returns whatever it still holds.

**Two credentials reach this route.** A `tk_` publish token reaches the one topic it was issued for, which is what an alerting source holds. A management credential (§3, `ad_` in `selfhosted`, `dv_` in `relay` and `hosted`) reaches every topic its owner can already see through `GET /v1/topics`, and reaches nothing else. The app holds a management credential and never holds a `tk_`, because a topic token is shown once on creation and then goes out to a monitoring tool. Without this, the app cannot read its own low-priority history.

Scoping is the same as §3. A management credential that does not own the topic answers `404`, never `403`, so it cannot be used to probe which topic names exist. An unknown or out of scope token answers `401`.

**What `since` accepts, and where the boundary falls.**

| Form | Example | Boundary |
|---|---|---|
| message id | `since=m_7f3k2p9q` | exclusive. That message is not returned. An id the server does not know answers `200` with an empty body. |
| unix timestamp | `since=1757462400` | exclusive |
| duration | `since=10m` | inclusive |
| `all` | `since=all` | everything the server still holds |
| omitted | | inclusive, last 12 hours |

The split between exclusive and inclusive is deliberate: paging with the last id you saw must not hand you that message twice, while a duration is a window you asked to see all of.

---

## 3. Crit Alarm API

All `/v1/` routes require a management credential. Which one depends on the server's `mode` (§3.4).

| Mode | Credential | What it reaches |
|---|---|---|
| `selfhosted` | admin token `ad_...` | the whole server. One operator, one server, no tenants. |
| `relay`, `hosted` | device token `dv_...` (§4.2) | only the account that device belongs to. |

```
Authorization: Bearer ad_xxxxxxxxxxxxxxxxxxxx     # selfhosted
Authorization: Bearer dv_xxxxxxxxxxxxxxxxxxxx     # relay, hosted
```

The admin token is generated on first boot, printed to the log, and retrievable with `critalarm token show`. It is the only credential the app holds for a self-hosted server. Rotating it: `critalarm token rotate`.

A hosted server never hands an app an admin token. One global credential shared by every client would expose every tenant's topics, so `ad_` is refused in `relay` and `hosted` mode and `dv_` is refused in `selfhosted` mode.

A device token reaches only rows owned by its account. A topic or incident belonging to another account answers `404`, never `403`, so the token cannot be used to probe which topic names exist.

Wrong, missing, or out of scope → `401`.

### 3.1 Topics

```
GET    /v1/topics
→ 200 [{ "name":"prod", "critical":true, "repeat_interval_s":30, "max_ring_s":1800, "desk_timer_s":600, "relay_content":"none", "created_at":...,
           "relay_name":"<43 characters of [A-Za-z0-9_-]>" }]   // relay_name: selfhosted mode only

POST   /v1/topics
  { "name":"prod", "critical":false, "token_name":"CI server" }   // critical and token_name optional
→ 201 { ...topic, "token":"tk_...", "token_id":"tok_...", "token_name":"CI server" }   // token returned ONCE, on creation only
→ 409 {"code":40901,"http":409,"error":"topic already exists"}
→ 429 {"error":"cap","cap":"critical_topics"}                // only when critical is true

PATCH  /v1/topics/{name}
  { "critical":true, "repeat_interval_s":30, "max_ring_s":1800, "desk_timer_s":600 }
→ 200 { ...topic }
→ 429 {"error":"cap","cap":"critical_topics"}                // only when flipping critical on

DELETE /v1/topics/{name}
→ 204

GET    /v1/topics/{name}/tokens
→ 200 [{ "token_id":"tok_...", "name":"CI server", "created_at":... }]  // ids and names; never a token value
→ 404 {"error":"not found"}

POST   /v1/topics/{name}/tokens
  { "name":"Grafana" }                             // optional
→ 201 { "token":"tk_...", "token_id":"tok_...", "name":"Grafana" }   // additional token; token returned once

PATCH  /v1/topics/{name}/tokens/{token_id}
  { "name":"Grafana prod" }                        // required
→ 200 { "token_id":"tok_...", "name":"Grafana prod", "created_at":... }
→ 404 {"error":"not found"}

DELETE /v1/topics/{name}/tokens/{token_id}
→ 204
→ 409 {"error":"topic must retain a token"}        // refusing to delete the last one
```

`critical` defaults to `false` on creation. A topic that rings has to be switched on deliberately, so the default stays `false`.

`relay_content` is read-only here; it is server config.

**`relay_name` is the secret half of a topic's hash.** A server in `selfhosted` mode makes one for every topic: 32 random bytes written as 43 characters of base64url. It is on every topic object the server returns (`GET`, `POST`, `PATCH`), it never changes for the life of the topic, and no request can set it. A topic that existed before the server was upgraded gets one at the upgrade. No route without a management credential returns it, and it is never written to a log. A server in `relay` or `hosted` mode leaves the field out.

**The app picks the hash from the topic object.** A topic with a `relay_name` is subscribed as `sha256(base_url + "/" + relay_name)`. A topic without one is subscribed as `sha256(base_url + "/" + name)`, as before. `base_url` is the one from `GET /v1/info` in both cases. An app that learns a `relay_name` for a topic it had subscribed by name adds the new subscription first and removes the old one after the relay has answered `204`, so there is no moment with neither. Between the two calls the device holds both, and a server that still pushes the plain hash (§4.1) reaches it twice for one event. A push to a device carries no `message_id` (§5), so the app cannot tell the second push from the first. It handles the second as it handles any push for an incident it already knows, which can start the ring for that incident again. No alarm is missed. This lasts only for the time between the two calls.

**A token name is optional on the way in and always present on the way out.** `token_name` on topic creation and `name` on `POST .../tokens` may be left off; `name` on the `PATCH` may not. A name is trimmed and then cut to 40 characters, so a longer one is shortened rather than refused. A name that is empty after trimming counts as missing, and a missing name becomes `Token N`, where N is the topic's current token count plus one. Names are not unique inside a topic, so two tokens may carry the same one. That has a visible edge: delete `Token 2` of three and mint another, and the topic holds two rows called `Token 3` until somebody renames one. Making that impossible needs a per-topic counter that survives deletes, which is more state than the problem is worth.

**Every token has a `token_id`, including the one creation hands back.** `DELETE /v1/topics/{name}/tokens/{token_id}` is keyed on it, so a token returned without one could never be revoked, and the creation token is the one that actually ships out to a monitoring tool. A topic always keeps at least one token; deleting the last one answers `409`.

**A token value is returned once and never again.** The server keeps a SHA-256 hash of the token, not the token, so it has nothing to show a second time. `GET /v1/topics/{name}/tokens` lists `token_id`, `name` and `created_at`, and never a token value. It is how a client that lost the value still finds the id to revoke, ordered oldest first. There is no paging: a topic holds few enough tokens that the whole list fits in one answer.

**Creating a topic that already exists answers `409`, not `500`.** Names are unique per account. A client that retries after a dropped `201` will hit this, so it must be a clean, JSON answer.

**Out of range numbers on `PATCH` are ignored, not rejected.** A value outside what the server accepts leaves the stored value unchanged and still answers `200` with the current topic. Read the response rather than assuming the write landed.

### 3.2 Incidents

```
GET  /v1/incidents[?limit=20][&since=<unix ts>][&state=open|acked|closed|expired][&topic=prod]
→ 200 [{ "id":"inc_9a8b7c", "topic":"prod", "state":"open",
          "opened_at":..., "acked_at":null, "closed_at":null, "last_message_at":...,
          "updated_at":..., "messages":[ { ...message object } ] }]

GET  /v1/incidents/{id}
→ 200 { ...incident }                       // used by iOS NSE to fetch title/body in relay-content: none

POST /v1/incidents/{id}/ack                 // stage 1, "I'm up"
→ 200 { ...incident, "state":"acked", "desk_timer_fires_at":... }
→ 409 if state is not open

POST /v1/incidents/{id}/close               // stage 2, "At my desk"
→ 200 { ...incident, "state":"closed" }
→ 409 if state is not acked
```

**`limit` defaults to 20 and stops at 200.** Leave it off and you get 20, which is the trap: a
client that omits it is not asking for everything, it is asking for 20. Ask for more than 200 and
you get 200. Below 1, or anything that is not a whole number, answers
`400 {"error":"invalid request"}`.

Newest first, by `opened_at`. There is no paging in v1, so 200 is the most incidents one call can
return, and a client that wants a longer history cannot reach past it yet. Send `limit` explicitly
on every call.

**`since` is a unix timestamp in seconds, exclusive, on `updated_at`.** Only incidents that changed
after that second are returned. `updated_at` is set when the incident opens and moves forward on
every new message, ack, close, expire and reopen, so an incident the client already holds comes
back when its state changes. It combines with `state`, `topic` and `limit`. Anything that is
not a whole number answers `400 {"error":"invalid request"}`. This is the form a client uses when
it keeps its own copy: send the newest `updated_at` it holds and merge what comes back. Unlike the
poll route (§2), no message id, duration or `all` form is accepted here.

**On a `relay` or `hosted` server this route never returns an incident older than the account's
`history_days` (§4.2).** The server deletes such rows on a schedule and hides them in between. A
`selfhosted` server has no window.


Each message in `messages` may carry `actions` (§1.3) and `source` (§1.6).

State machine:

```
open ──ack──▶ acked ──close──▶ closed
 │ ▲            │
 │ └── desk_timer expired (reopen)
 └── max_ring expired ──▶ expired
```

### 3.3 Test alarm

```
POST /v1/test?topic=prod
→ 200 { "incident_id": "..." }
```

Publishes a priority-5 message titled `Crit Alarm test` to the topic through the normal path. Exists so "Ring me now" is a single call. Requires the topic to be `critical: true`; otherwise `409 {"error":"topic is not critical"}`. Counts against the publish limit (§1.8) and answers `429 {"code":42901,"http":429,"error":"rate limited"}` over it.

### 3.4 Server info

```
GET /v1/info                                 // no auth
→ 200 { "name":"critalarm", "version":"0.1.0", "base_url":"https://alerts.example.com",
        "relay_url":"https://relay.critalarm.app", "relay_content":"none",
        "mode":"selfhosted" | "relay" | "hosted",
        "features":["actions","heartbeat"] }          // 1.29.0
```

The app calls this first when a server URL is added, to validate the URL and read `base_url` for hash derivation.

**`mode` is a setting, not a guess.** The operator sets it to `hosted`, `relay` or `selfhosted`. When it is absent the server infers it from whether push credentials and a relay URL are configured, which is what earlier versions always did. Inference gets one case wrong: an operator who self-hosts with their own APNs key has a push provider and no relay URL, so they are inferred as `relay`, which switches on anonymous accounts, caps and billing on their own hardware. Such an operator sets `mode: selfhosted` explicitly.

**`features` names what this server does beyond 1.28.0.** It is a list of strings. A server
built before 1.29.0 leaves the field out, and a client reads a missing field as an empty list.
A client treats a name it does not know as absent. The names in 1.29.0:

| Name | Served by | Section |
|---|---|---|
| `actions` | every mode | §1.3, §1.6 |
| `heartbeat` | every mode | §3.10 |
| `watchdog` | `relay`, `hosted` | §4.6 |
| `receipts` | `relay`, `hosted` | §4.7 |

A phone asks its own server about `actions` and `heartbeat`. It asks the relay it registered
with (the server's `relay_url`, `GET /v1/info` on that host) about `watchdog` and `receipts`.

### 3.5 Send to a topic

```
POST /v1/topics/{name}/send
  { "title":"Backup failed", "message":"nas-backup exited 1", "priority":5, "tags":["warning","skull"] }
→ 200 { "id":"m_7f3k2p9q", "incident_id":"inc_9a8b7c" }    // incident_id null unless an incident opened
```

Publishes to the topic through the same path as §1, so every §1.7 priority rule applies unchanged. A priority-5 post to a topic with `critical: true` opens or joins an incident and returns its id, exactly as `POST /{topic}` does.

`title`, `priority` and `tags` are optional. `message` is required. `priority` defaults to `3`. Values and meanings are §1.3's.

**Why this exists.** A topic token is shown once, on creation, and then goes out to a monitoring tool. The dashboard and the app never hold one, so without this route they cannot send to a topic they own. This route takes the management credential instead, which the app already has.

Counts against the publish limit (§1.8), in the same window as `POST /{topic}`, and answers `429 {"code":42901,"http":429,"error":"rate limited"}` over it.

Same scoping as the rest of §3: a topic the credential does not own answers `404`. A topic name that exists but is out of scope is indistinguishable from one that does not exist.

This route does not mint, return, or require a `tk_`. It never appears in a publish example for an alerting source, which must keep using §1 with its own topic token.

### 3.6 Health

```
GET /v1/health                               // no auth
→ 200 { "ok": true }
```

For a load balancer, a container health check, or an uptime probe. It touches no database row and says nothing about the server beyond the process being up. Use `GET /v1/info` (§3.4) for anything a client needs to make a decision about.

---

### 3.7 Accounts and sign-in

**Not available in `selfhosted` mode.** A self-hosted server has one operator, one `ad_` token and no accounts to sign in to. Every route in this section answers `501 {"error":"not supported in selfhosted mode"}` there. It is `501` and not `404` so that a client can tell "this server does not do sign-in" apart from "you typed the path wrong", which means these routes are mounted in `selfhosted` mode purely to refuse.

**Signing in does not create an account.** The account already exists: registration made it (§4.2) and it has owned topics, subscriptions, caps and billing ever since. Signing in attaches an identity to it. Reading it the other way round is the single most expensive mistake available here, because it implies moving data that never has to move.

**The credential.** Two things are proven at once: who the person is, and which account this handset brings. One `Authorization` header cannot carry two secrets, so the device token stays in the header exactly as on every other `/v1/` route, and the identity travels in the body. The `identity_token` is issued by the server's own auth surface, not by Apple or Google directly.

**Two providers with one address.** When a person signs in with a provider for the first time and the address it gives matches an identity the server already holds, the auth surface treats the sign-in as that identity, and `POST /v1/account/link` then handles it as any returning identity. It does so only when the provider marks the address as verified (`email_verified`), for Apple and Google alike. An unverified match is refused at the auth surface with `401` and no `identity_token` is issued. Sign in with Apple at Work & School can send `email_verified` false. An address that matches nothing gets a new identity, which `link` adds to the account as described below.

```
POST /v1/account/link                                   // sign up, sign in, or add a provider
  Authorization: Bearer dv_...
  { "identity_token":"...", "intent":"sign_in",         // intent is "sign_in" or "link".
                                                        // Absent means "sign_in".
    "proof_token":"..." }                               // intent "link" only, see "Adding needs proof"
→ 200 { "account_id":"acc_...", "outcome":"claimed" }
        // the identity was new. It now points at this device's own account.
        // Nothing moved. This is the common path and it is cheap.
→ 200 { "account_id":"acc_...", "outcome":"attached" }
        // the identity already had an account, and this device's account was
        // empty, so there was nothing to decide. The device now belongs to the
        // identity's account and the empty one is tombstoned. dv_ does not change.
→ 200 { "account_id":"acc_...", "outcome":"linked" }
        // intent "link" only. The identity was new and this device's account
        // already held one, so the account now holds both. Nothing moved.
→ 200 { "account_id":"acc_...", "outcome":"already_linked" }
        // the identity already points at this device's own account. Sending the
        // same link twice is safe, which is what a retry after a dropped reply is.
→ 409 { "error":"choose",                               // the app must ask, per device
        "into_account":"acc_...",                       // the identity's account
        "topics":3, "incidents":12 }                    // what this device's account would bring
→ 409 { "error":"account has another identity" }        // intent "sign_in", and this device's
                                                        // account is already claimed
→ 409 { "error":"identity has another account" }        // intent "link", and the identity already
                                                        // points at a different account
→ 409 { "error":"proof required" }                      // intent "link", this device's account holds an
                                                        // identity, and proof_token is missing, invalid,
                                                        // expired or belongs to an identity not on it
→ 409 { "error":"cap", "cap":"identities" }             // the account already holds 6 identities
→ 401
```

**`intent` is the app telling the server which screen the person was on.** Two requests can carry the same device token and the same brand new identity and mean opposite things. On the sign-in screen it means "this is me, put me on my account", and if the device's account already belongs to somebody else that is the shared-handset case and answers `409`. On the account screen, under a button that says add another way to sign in, it means "also let me in with this one", and the identity joins the account the device already has. The server has no way to tell those apart on its own, so it does not try.

A client that never sends `intent` behaves exactly as it did in 1.12.0, with one exception. Signing in again with the identity that already points at this device's own account used to answer `claimed`; it now answers `already_linked`. Both mean the person is signed in and nothing moved, so a client that treats an unknown outcome as success is unaffected, and one that switches on the string needs the new case.

**`linked` is `link` only. `already_linked` is not.** `linked` is the one outcome a client has to ask for. `already_linked` is reachable under either intent, because "this identity is already on this account" is true whichever screen the person came from, and a retry after a dropped reply has to be safe on both.

**`link` against an account that holds no identity yet answers `claimed`, not `linked`.** Nothing is being added to, so it is the ordinary first claim. No screen should reach this, because the button that sends `link` only exists once somebody is signed in, but a client that sends it anyway gets the sensible answer rather than an error.

**Adding needs proof.** Since 1.28.0, `intent: "link"` on an account that already holds at least one identity needs `proof_token`: a live session token of an identity that is already on this device's account. `identity_token` says which identity is being added and `proof_token` says the person adding it is already signed in to the account. Without it the device token alone could add an identity, and an added identity can do everything the first one can, account delete included, so anyone holding an unlocked handset could take the account. The check runs before every `link` outcome except `already_linked`, which changes nothing, and except the first claim of an account holding no identity, where there is nothing to prove against. `409` and not `401` or `403`, for the sake of apps built before 1.28.0. They treat `401` as a dead session and sign the person out, and they do not expect `403` from this route at all, so the add would hang. An unknown `409` they already show as an add that did not go through, which is what happened. `intent: "sign_in"` never reads `proof_token`.

An account holds at most 6 identities. A `link` that would add a seventh answers `409 {"error":"cap","cap":"identities"}`.

**More than one identity of the same provider is allowed.** Two Google identities with different addresses are two identities, and both may sit on one account. A server never refuses an identity for its provider alone.

An empty account means no topics and no incidents. That test matters more than it looks: registration runs long before any sign-in screen and creates an account unconditionally, so "a device with no account" cannot happen, and without the empty case every second-handset sign-in would prompt about an account holding nothing.

```
GET /v1/account/identities                              // the ways to sign in to this device's account
  Authorization: Bearer dv_...
  X-Identity-Token: ...                                 // optional. A live session of an identity
                                                        // on this account
→ 200 { "identities":[
          { "id":"idn_...",                             // opaque, stable, names one row below
            "provider":"google",                        // "apple" or "google"
            "email_hint":"z•••@gmail.com",              // always present unless email_hidden
            "email":"zed@gmail.com",                    // only with a valid X-Identity-Token
            "email_hidden":false,                       // true for an Apple private relay address
            "linked_at":1763000000,                     // unix seconds
            "current":true } ] }                        // the identity X-Identity-Token resolves to.
                                                        // Absent or false otherwise
→ 401                                                   // bad dv_
```

One row per provider sign-in, not per person record: an identity that signs in with both Apple and Google under one verified address (see "Two providers with one address") is two rows with two ids. The list is empty for an account that holds no identity. Rows are ordered by `linked_at`, oldest first.

**What a device token alone learns.** Without `X-Identity-Token`, or with one that is invalid, expired or of an identity not on this account, the reply carries no `email` on any row and never answers `401` for the header: a handset that has lost its session must still be able to say "this iPhone is on the account z•••@gmail.com". `email_hint` is made by the server: the first character of the local part, exactly three `•`, then `@` and the whole domain. The length of the local part is not recoverable from it. An address at `privaterelay.appleid.com` has `email_hidden: true` and carries neither `email` nor `email_hint`, with or without the header, because a relay address means nothing to the person it belongs to. A device token already reads the account's topics and history, so the hint tells its holder nothing more sensitive than what it can already see, and the route takes no parameter that could ask about any other account.

```
DELETE /v1/account/identities/{identity_id}             // remove one way to sign in
  Authorization: Bearer dv_...
  { "identity_token":"..." }                            // a session of any identity on this account,
                                                        // created no more than 300 seconds ago
→ 204
→ 401                                                   // bad dv_, or identity_token is missing, invalid,
                                                        // expired, or of an identity not on this account
→ 403 { "error":"recent sign-in required" }             // the session is valid and older than 300 seconds
→ 404                                                   // no such identity on this account
→ 409 { "error":"last identity" }                       // it is the only one the account holds
→ 409 { "error":"live incident", "incident_id":"inc_..." }   // an alarm is ringing. Acknowledge it, then retry
```

Any identity on the account may remove any other, or itself while another remains. That is what lets a person who has lost access to their Google account take it off with Apple. The session must be fresh, because a handset keeps its session for a long time and a reinstalled iPhone still holds it: the app runs the provider's sign-in again when the session it holds is older than 300 seconds.

The last identity is never removed. An account that had an identity and has none again could be deleted on the device token alone, which is what the identity was there to prevent. A person who wants no identity deletes the account.

Removal deletes that provider sign-in and the provider tokens held for it, after asking the provider to revoke them the way the account delete does. That call is best effort and never blocks. It also deletes every session of that identity except the one sent in `identity_token`, because a session does not record which provider made it and one made through the removed sign-in must not outlive it. The session that made the request is no more than 300 seconds old and is kept when it is of an identity that still has a provider sign-in, so removing Google while signed in with Apple under the same address does not sign the handset out. When the identity has no provider sign-in left, the identity itself goes, with every session it has. Topics, tokens, devices, incidents, billing and packs are not touched: billing belongs to the account, never to an identity. Only an `open` incident blocks.

Removing the identity this handset signed in with does not sign the handset out of the account: the device token is what holds it there. The app drops the session it holds and shows the account as needing a sign-in.

```
POST /v1/account/merge                                  // fold this device's account into the identity's
  Authorization: Bearer dv_...
  { "identity_token":"...", "into_account":"acc_..." }
→ 200 { "account_id":"acc_...", "merged_from":"acc_..." }
→ 409 { "error":"live incident", "incident_id":"inc_..." }   // acknowledge it first, then retry
→ 409 { "error":"already merged" }                      // either side is already a tombstone
→ 409 { "error":"same account" }                        // both credentials resolve to one account
→ 401
```

A merge keeps every `tk_` token working, on both sides. Topics are merged row by row and never renamed: a rename would make every live token answer `401` and would change the `topic_hash` every device is subscribed to, so a webhook would keep publishing while nobody was paged.

A merge is refused, not forced, while either side has an `open` or `acked` incident. Closing an alarm to tidy up an account is the wrong trade, and the person is the only one who should acknowledge it.

Merged history becomes mutually readable back to the beginning, because polling reads by topic. That is a reason to word the confirmation plainly, not to hide it.

```
POST /v1/account/switch                                 // start fresh instead of merging
  Authorization: Bearer dv_...
  { "identity_token":"...", "into_account":"acc_..." }
→ 200 { "account_id":"acc_..." }
→ 401
```

The device joins the identity's account and its old account is tombstoned, carrying nothing with it.

**This is the branch that can silently stop paging somebody.** Publishing authenticates on the topic token alone and never looks at the account, so an abandoned account's `tk_` tokens keep accepting publishes, keep opening incidents, and have no device left to ring. A `200` and nobody woken. So either the old account's tokens are revoked as part of the switch, or publishing to a topic whose account is tombstoned or deviceless answers `410 {"error":"account is gone"}`. One of the two is required. A switch revokes. Since 1.28.0 a `hosted` server also answers the `410` (§1.8) for any account left with no device, which covers the sign-out that removes the last handset, where nothing is revoked because signing in again must bring the alarms back. The prompt must also say the old tokens will stop working, because that is the part a person cannot guess.

```
POST /v1/account/join-token                             // mint a fresh aj_ for this account
  Authorization: Bearer dv_...
→ 200 { "join_token":"aj_..." }                          // shown once. Any older aj_ stops working
→ 401
```

Every call mints a new token and retires the one before it, so the reply is the only place the value ever appears. Nothing reads the current token back, because the server keeps a hash of it and not the token itself.

An account created before 1.11.0 carries no join token at all, and this is the only way it gets one. There is no backfill, on purpose: a token minted into a database that nothing can deliver to a handset is worse than an empty column. The same route is the way back after a lost phone, and the way to cut off a token somebody read over a shoulder.

Any device on the account may call it, the same way any device may delete a topic.

Not rate limited, because nothing else in §3.7 is. `link`, `merge`, `switch` and the account delete all run bare; the limiters are on the publish routes (§1.8) and on account creation (§4.2) only. Minting in a loop costs one row update and hands out a token that immediately retires the one before it, so the damage is bounded. Putting a limiter on the §3.7 write routes is worth doing as one job covering all of them, not as a rule this route alone carries.

```
DELETE /v1/account                                      // erase this device's account
  Authorization: Bearer dv_...
  { "identity_token":"..." }                            // required once the account has an identity.
                                                        // Any one of them is enough
→ 204
→ 401                                                   // bad dv_, or the account has an identity and
                                                        // identity_token is missing, invalid, or someone else's
→ 409 { "error":"live incident", "incident_id":"inc_..." }   // an alarm is ringing. Acknowledge it, then retry
```

An account with no identity is deleted on `dv_` alone. Every device on it holds the same authority, the way every device can already delete a topic. An account with an identity needs one of its identities as well, because a handset left in a drawer must not be able to wipe a signed-in account. An account holding two identities accepts either one: both belong to the same person, and asking for both would strand anybody who lost access to one.

Only an `open` incident blocks. An `acked` one does not: nothing is ringing, and a person must never be stuck unable to leave.

The erase covers the account, every tombstone that points at it, its devices and their push tokens, its topics with their tokens, messages and incidents, its billing ids, its packs, its devices' weekly check state and rounds, their watches (§4.6) and delivery receipts (§4.7), its topics' heartbeats (§3.10), its cancel answers (§3.9) and those of every tombstone that points at it, in the same transaction, and every sign-in identity on it with their sessions and provider tokens. Billing events stay as the dedup log with their account reference cleared, so a late webhook still finds its event id and applies nothing (§4.3). Before erasing, the server asks Apple and Google to revoke the provider tokens it holds. That call is best effort and never blocks the delete.

After `204` every credential of the account is dead: `dv_`, `aj_` and every `tk_`. The app treats it like signing out and registers again with a new `device_id`. The other devices on the account get `401` on their next call and do the same.

Deleting the account does not cancel a store subscription. The app must say so before it calls this route.

**Signing out needs no route.** It is `DELETE /relay/v1/devices/{device_id}` (§4.2) followed by a fresh registration with a new `device_id`. That leaves the old account intact and reachable by signing in again, and it gives the handset a working credential on a new anonymous account.

Doing it any other way bricks the handset. Clearing `dv_` while keeping `device_id` is a permanent `401`: the app only registers when it has no token, and registering a known `device_id` needs the token it no longer has. Keeping the token is not a sign-out at all, because every `/v1/` route authenticates on it.

**Two cases are deliberately undefined and must answer `409`, never `500`.** Signing in (`intent: "sign_in"`) on a device whose account is already claimed by a different identity, which is the shared-handset case; and linking (`intent: "link"`) an identity that already points at another account. Both are decisions about whose data wins, and a unique constraint is not allowed to make them.

One constraint does go, on purpose. `account_identities.account_id` stops being unique, because an account holding two identities is the whole point of 1.14.0. `user_id` stays the primary key: one sign-in identity still points at exactly one account, and that is what makes `linked` and `already_linked` tell apart.

### 3.8 Relay challenge

```
GET /v1/relay-challenge/{challenge}          // no auth
→ 200 { "challenge":"<the same value>",
        "relay":"relay.critalarm.app" }      // host of the relay this server is asking, with its port if it names one
→ 404 {"error":"not found"}
```

The server's half of relay registration (§4.1). A server makes a random `challenge` just before it asks a relay for a key, and answers `200` for that value only, and only until the registration call returns or 60 seconds pass, whichever is first. Every other value answers `404`, including one the server made earlier. The route needs no auth because the relay holds no credential for the server yet, and it gives nothing away: a caller learns only whether a value it already knows is the one in flight.

`relay` is the host part of the server's `relay-url`, lower case. It says which relay the value was made for. A relay issues a key only when `relay` is one of its own public host names, which come from its configuration and never from the request, so a party that is handed a challenge cannot spend it at a different relay.

A server in `relay` or `hosted` mode never asks another relay for a key, so it answers `404` to everything here.

### 3.9 Cancel reason

**Only on `hosted`, and an exception to the credential rule.** The `hosted` tier is sold by a server in `hosted` mode and nowhere else, so only `hosted` mode takes an answer. `selfhosted` and `relay` answer `501` before any credential is checked. That departs from the rule at the top of §3 ("Wrong, missing, or out of scope → 401"), on purpose: the refusal says "this server takes no answer", whoever asks. In `selfhosted` the body is the one §3.7 already uses for its routes. §3.7 does not refuse in `relay` mode, where those routes work, so the `relay` refusal is new to this route. The route is mounted in every mode so a client can tell a refusal from a path typed wrong.

```
POST /v1/account/cancel-reason
  Authorization: Bearer dv_...
  { "reason":"price"|"unused"|"selfhost"|"missing"|"broken"|"other",
    "text":"Optional. 500 characters at most.",
    "app_version":"1.0.0+12",
    "platform":"ios"|"android"|"macos" }
→ 204
→ 400 {"error":"invalid request"}
→ 400 {"error":"invalid reason"}
→ 400 {"error":"text too long"}
→ 401
→ 403 {"error":"tier","tier":"hosted"}
→ 413 {"error":"request too large"}
→ 429 {"error":"rate limited"}
→ 501 {"error":"not supported in selfhosted mode"} | {"error":"not supported in relay mode"}
```

**What it is.** One person's answer to "What made you cancel?". The app sends it the first time it opens after it learns that the account's `hosted` tier will not renew: once when the person taps one of the six choices, and a second time if the person also writes a few words. The route creates no alert, sends no push and opens no incident. Only the store knows that a plan is ending, so the client decides when to send and the server never asks.

**The credential, and who may send.** A `dv_` device token, as on every `/v1/` route in `hosted` mode. No sign-in is needed. A missing or wrong token answers `401`. Registration is open and makes a `free` account for anyone, so the route takes an answer only from an account that is on `hosted` now or was ever moved to `hosted`. That includes a trial and a manual grant, and it does not mean the account paid. A cancelled plan that is still running is still `hosted`. The server knows "was ever assigned" from the tier changes it already records (`tier_changes`): the account, or an account merged into it, has a record of moving to `hosted`. Any other account answers `403 {"error":"tier","tier":"hosted"}`, stores nothing, and the client does not retry. A tier set by hand, outside the code paths that record a change, leaves no record, and an account with only such a tier is refused once it is no longer `hosted`. A tier move from before the record existed has no row either.

**One answer per account per 30 days.** The request carries no key. The server keeps at most one answer per account in any rolling 30 days, and the first call in that window creates it. The current answer of an account is the newest one first stored within the last 30 days. Every call from that account while it has a current answer is a repeat of it, whatever phone sent it. So two phones on one account make one answer, and a retry makes none. The window runs from the time the answer was first stored. A repeat does not extend it. A call made 30 days or more after the current answer was first stored has no current answer and creates a new one. A person who cancels, resubscribes and cancels again more than 30 days later gives a second answer. One who does it inside 30 days adds to the first.

**A repeat.** A repeat never changes `reason`, `app_version` or `platform`. If the current answer has no text yet and the repeat carries non-empty text, the text is stored, once. Once text is set it is never replaced. A repeat that differs in any other way stores nothing new. Every accepted call answers `204`, so the client cannot tell a new answer from a repeat and does not need to. This is why the text send after the reason send is safe: whichever arrives first creates the answer, and the text is kept if the other call had none. A retry that carries no text, or older text, changes nothing.

**`text`.** Optional: absent and `null` are both valid. It is trimmed, and empty after trimming means no text. It is at most 500 Unicode characters after trimming, counted as code points, so an emoji counts as one. Stored as plain text and never rendered as markup.

**`app_version` and `platform`.** `app_version` is 1 to 32 characters of letters, digits, `.`, `+`, `_` and `-`, for example `1.0.0+12`. `platform` is one of the values §4.2 accepts: `ios`, `android` or `macos`.

**Size.** The body is measured on the raw request bytes, before any parsing, and may be at most 8192 bytes. A valid request always fits: a `text` of 500 characters is at most 6000 bytes when every character is an emoji written as two `\u` escapes (12 bytes each), and the other fields take under 200. Over 8192 bytes answers `413 {"error":"request too large"}`.

**Order of checks.** The route stops at the first that fails, and each refusal has one status and one body:

1. The mode: `501`, in `selfhosted` and `relay`.
2. The credential: `401`.
3. The request limit: `429 {"error":"rate limited"}`.
4. On `hosted` now or ever: `403 {"error":"tier","tier":"hosted"}`.
5. The size of the raw body: `413 {"error":"request too large"}`.
6. The body is a JSON object, `reason` is a string, `text` is a string, `null` or absent, `app_version` and `platform` have the right shape: `400 {"error":"invalid request"}`.
7. `reason` is one of the six: `400 {"error":"invalid reason"}`.
8. `text` is at most 500 characters after trimming: `400 {"error":"text too long"}`.
9. Store or repeat: `204`.

**The request limit.** An account may make at most 30 calls to this route in any rolling hour. Every call that passes the credential check counts, whatever its outcome, so repeats and refused calls are limited too. A call the limit itself refuses is not counted. A legitimate client makes at most 16: two phones, each with two first-time calls and three retries of each. The count is kept in memory by the server process and a restart clears it. It is a best-effort brake on a loop, not a quota. What bounds the stored data is the rule of one answer per account per 30 days.

**What is stored, and for how long.** The account id, the time the answer was first stored, the reason, the text, the app version, the platform and the time it last changed. Not stored: topic names, device ids, message content, a sign-in email, an IP address. The request log shows the path and the status and never the body. No route returns an answer. The operator reads answers with `critalarm cancel-answers` (§4.4). An answer is kept for 365 days after it was first stored and is then deleted by the same prune as history, which runs every hour (§4.2). It is deleted with the account: `DELETE /v1/account` and the operator erase (§3.7, §4.4) delete the cancel answers of the surviving account and of every account in its tombstone family, in the same transaction as the account. A merge or a switch leaves an answer on the account it was written on, which is why the erase reaches the tombstones. The text is the person's own words and can name anything. It is never sent to a third party.

### 3.10 Heartbeat

A heartbeat makes a topic ring when a job stops reporting. The job pings the topic on a
schedule. When a ping is late the server publishes a priority-5 message to the topic through
the same path as `POST /{topic}` (§1), so §1.7 decides what happens: an incident on a topic
with the critical switch on, a heads-up on a topic with it off.

```
GET    /v1/topics/{name}/heartbeat
→ 200 { "enabled":true, "period_s":86400, "grace_s":3600,
        "state":"new"|"up"|"late",
        "last_ping_at":1765400000, "due_at":1765490000, "late_at":null,
        "ping_url":"https://api.critalarm.app/v1/ping/backups" }
→ 200 { "enabled":false }                    // the topic has no heartbeat
→ 404 {"error":"not found"}

PUT    /v1/topics/{name}/heartbeat
  { "period_s":86400, "grace_s":3600 }       // both required
→ 200 { ...heartbeat }
→ 400 {"error":"invalid request"}            // a value missing or out of range
→ 404 {"error":"not found"}

DELETE /v1/topics/{name}/heartbeat
→ 204                                        // also when the topic had none
→ 404 {"error":"not found"}
```

These three routes take the management credential like the rest of §3, with the same
scoping: a topic of another account answers `404`.

| Field | Meaning |
|---|---|
| `period_s` | how often the job pings. 60 to 2592000 (30 days) |
| `grace_s` | how long past `period_s` the server waits before it calls a ping late. 60 to 86400 |
| `state` | `new`: no ping yet. `up`: the last ping was on time. `late`: the server published for a missed ping and no ping has come since |
| `last_ping_at` | epoch seconds of the last ping, or `null` |
| `due_at` | the second after which the next ping is late, or `null` while `state` is `new` |
| `late_at` | when the server published for the current late state, or `null` |
| `ping_url` | where the job pings. Built from `base_url`. It holds no token |

A value out of range on `PUT` answers `400` and changes nothing. This differs from
`PATCH /v1/topics/{name}` (§3.1), which ignores such values, because a heartbeat stored with a
period the person did not ask for would ring at the wrong time. A `PUT` on a topic that already
has a heartbeat replaces both numbers and keeps `state`, `last_ping_at` and `late_at`. When the
state is `up`, `due_at` moves to `last_ping_at + period_s + grace_s`.

**The ping.**

```
GET  /v1/ping/{topic}
POST /v1/ping/{topic}
  Authorization: Bearer tk_...               // or Basic, or ?auth=, as §1.2
→ 200 { "ok":true, "due_at":1765490000 }
→ 400 {"code":40001,"http":400,"error":"invalid topic name"}
→ 401 {"code":40101,"http":401,"error":"unauthorized"}
→ 404 {"error":"no heartbeat"}                // the topic exists and has no heartbeat
→ 413 {"code":41301,"http":413,"error":"message too large"}
→ 429 {"code":42901,"http":429,"error":"rate limited"}
```

**The ping takes a topic token, an exception to the rule at the top of §3.** A job holds a
`tk_`, never a management credential. Any token of the topic pings it, in any of the three
forms §1.2 accepts. A wrong or missing token answers `401` in ntfy's shape. The body is not
stored and may be at most 4096 bytes. A ping publishes nothing, stores no message and never
rings. It sets `last_ping_at`, sets `state` to `up` and moves `due_at` to
`now + period_s + grace_s`.

**Pings have their own rate limit:** 60 per rolling 60 seconds per client address (§1.8 says
which address). They do not count in the publish window of §1.8, so a busy cron host can never
use up the window an alarm needs.

**When a ping is late.** The server checks heartbeats on the same schedule as incident timers.
When the clock passes `due_at` with `state` `up`, the server sets `state` to `late`, sets
`late_at`, and publishes one priority-5 message to the topic, as if `POST /{topic}` had been
called with that priority. Its title is the topic name and its body says when the last ping
came. The message carries `"source":"heartbeat"` (§1.6). Every rule of §1.7 and §1.8 applies to
that publish:

- Critical switch on: an incident opens, or joins the open one. The repeat loop, the
  acknowledge, the desk timer and `max_ring_s` are the ones every incident has.
- Critical switch off: a heads-up. On a `relay` or `hosted` server it counts against
  `caps.p4_daily`, and over the cap nothing is stored or sent.
- In `hosted` mode, an account with no device gets nothing, as §1.8 says for any publish.

A heartbeat publishes once per late state. It publishes again only after a ping has set
`state` back to `up` and that ping is late in turn.

**A ping never acknowledges or closes an incident.** A ping that arrives while an incident is
open or acked moves the heartbeat to `up` and leaves the incident to the person, who handles
it like any other: "I'm up", then "At my desk".

**A heartbeat with no ping yet never rings.** `state` stays `new` and `due_at` stays `null`
until the first ping. Setting up the job can take longer than one period.

**A restart counts as a ping only when the expected ping fell inside the downtime.** While it
runs, the server writes the time it was last alive once a minute. On start, before its first
check, it takes the downtime as the span from that time to the start. For every heartbeat in
state `up` whose expected ping (`last_ping_at + period_s`) falls inside the downtime, and which
no earlier restart has excused since its last ping, it moves `due_at` to
`start + period_s + grace_s`. A job that pinged while the server could not answer is not called
late for it. Every other heartbeat keeps its `due_at`, so a restart that misses no ping changes
nothing, and a job that keeps missing is never excused twice in a row. The cost: a job that
stopped during the downtime is found up to one period later than it would have been. A server
that has no record of when it was last alive excuses nothing.

**Deleting.** Deleting the topic deletes its heartbeat. Merging accounts (§3.7) keeps every
topic's heartbeat with the topic. A heartbeat holds no credential of its own: revoking the
token a job pings with stops the pings, and the heartbeat goes late.

**Modes and plans.** Every mode serves §3.10, and a server that does reports `heartbeat` in
`features` (§3.4). A self-hosted server has no cap on heartbeats. No tier changes how a late
heartbeat rings.

## 4. Relay API

Only served when push credentials are configured (relay and hosted modes).

### 4.1 Server → relay

```
POST /relay/v1/push
Authorization: Bearer rk_...                 // relay key, from POST /relay/v1/servers below

{
  "topic_hash": "sha256hex",                 // sha256(base_url + "/" + topic)
  "topic": "prod",                           // what the hash was made from: the topic's relay_name (§3.1), or its name. checked, then dropped
  "incident_id": "inc_9a8b7c",               // null on p4, and on a p5 whose topic has the switch off
  "message_id": "m_7f3k2p9q",
  "priority": 5,
  "kind": "open" | "repeat" | "reopen" | "p4" | "p5"    // p5: priority 5 on a topic whose switch is off
        | "ack" | "close" | "expire",                    // state changes, never ring (§5.2)
  "ring_until": 1757464200,                  // epoch seconds, opened_at + max_ring_s; null on p4 and the state kinds
  "title": "...",                            // only when relay_content: full
  "body": "..."                              // only when relay_content: full
}
→ 202
→ 400 {"error":"invalid request"}            // includes a missing or malformed topic
→ 401 {"error":"unauthorized"}               // no key, an unknown key, or a key that was replaced
→ 403 {"error":"topic mismatch"}
→ 429 {"error":"cap", "cap":"p4_daily"}      // a p4, or a p5 with no incident_id, and every subscribed account is at its cap
```

**A key pushes only its own server's topics.** The relay keeps the `base_url` a key was registered with. On every push it works out `sha256(base_url + "/" + topic)` and compares it with `topic_hash`. Equal, the push goes on. Different, the relay answers `403 {"error":"topic mismatch"}` and rings nobody. `topic` must have the shape of a topic name (§1.1, `[-_A-Za-z0-9]{1,64}`), which a `relay_name` also has, so the last `/` of the hashed string always sits between the `base_url` and the name and no other `base_url` can produce the same string. The relay uses `topic` for this check and nothing else: it does not store it, write it to a log or put it in a push.

**A topic with a `relay_name` has two hashes, and the server may push both.** The secret hash is `sha256(base_url + "/" + relay_name)`, pushed with `topic` set to the `relay_name`. The plain hash is `sha256(base_url + "/" + name)`, pushed with `topic` set to the name. An app from before 1.21.0 is subscribed to the plain hash, and an app from 1.21.0 on is subscribed to the secret one. The server setting `relay-plain-hash` (`RELAY_PLAIN_HASH`) decides whether the plain push is sent: `on` sends both pushes for every event, `off` sends the secret one only. The default is `on` in this version. Both pushes carry the same `incident_id`, `message_id`, `kind` and `ring_until`. The server works out both hashes from the `BASE_URL` it is running with. While `relay-plain-hash` is `on`, a stranger who guesses the name can still subscribe to the plain hash, so an owner whose phones all run an app from 1.21.0 on turns it `off`. The relay cannot tell the two pushes apart and does not need to: each passes the same check.

**Every key needs `topic` on every push**, including a key issued before 1.20.0. A push without it answers `400 {"error":"invalid request"}`. Until 1.22.0 a key from before 1.20.0 could push without `topic`, and then nothing tied its pushes to one server.

**A heads-up reaches only accounts under their cap.** A heads-up is a `p4`, or a `p5` with no `incident_id`, which is priority 5 on a topic whose switch is off (§1.7). The relay finds every account subscribed to `topic_hash` and sends a heads-up only to those still under `caps.p4_daily` for the current UTC day (§4.2), charging each of them one. An account at its cap gets nothing, even when another account on the same hash is under its own. When every subscribed account is at its cap the relay answers `429 {"error":"cap","cap":"p4_daily"}`. No other push is capped: a `p5` that carries an `incident_id` belongs to an alarm, like `open`, `repeat` and `reopen`.

```
POST /relay/v1/servers                       // no auth
  { "base_url":"https://alerts.example.com", "version":"0.5.0",
    "challenge":"<32 to 128 characters of [A-Za-z0-9_-]>" }
→ 201 { "relay_key":"rk_..." }
→ 400 {"error":"invalid request"}            // a missing field, or a challenge of the wrong shape
→ 400 {"error":"invalid base_url"}
→ 403 {"error":"registration closed"}
→ 422 {"error":"challenge failed"}
→ 429 {"code":42901,"http":429,"error":"rate limited"}
```

**Registration proves the server answers at `base_url`.** Before it answers, the relay sends `GET {base_url}/v1/relay-challenge/{challenge}` (§3.8) and issues a key only for a `200` whose `challenge` is the same value and whose `relay` is one of this relay's own public host names. The relay takes those from its configuration (the hosts of its `base-url` and `relay-url`, plus any its operator adds) and never from the request. Anything else, a timeout, a redirect or a body that does not match is `422 {"error":"challenge failed"}`. A stranger who registers somebody else's `base_url` fails here, because that server answers `404` to a value it did not make. The server makes a fresh random `challenge` for every attempt, at least 32 characters from a cryptographic source.

`base_url` rules. It is the server's own `base_url`, the same string `GET /v1/info` reports and the app hashes with. It must be `https`, name a host and not an IP address, carry no user name, password, query or fragment, not end in `/`, and be at most 200 characters. The host has at least two labels and is not under a name kept for local use (`localhost`, `.local`, `.internal`, `.lan`, `.home.arpa`). The port is 443, which is the default, or 8443. A path is allowed: segments of `[A-Za-z0-9._~-]`, none of them `.` or `..`. The host must resolve to public addresses only: the relay does not call a loopback, private, link-local or otherwise reserved address, and does not follow redirects. A `base_url` that breaks a rule is `400 {"error":"invalid base_url"}`. So a server that only answers on a home network or a private overlay cannot get a key this way.

**One key per `base_url`.** A registration that passes the challenge for a `base_url` that already has a key gets a new key, and the old one answers `401` from then on. This is how a server that lost its database gets back on the relay. A server that gets `401` on a push throws its key away and registers again.

The relay limits how often one client address may call this route, and how many challenges it confirms at once, and answers `429` over a limit. Its operator can close registration, and then every call answers `403 {"error":"registration closed"}`. An operator can also give out a registration secret: a call that carries it as `Authorization: Bearer <secret>` skips the challenge and the address rules, for a server the operator runs on a private network. The key it gets is tied to its `base_url` like any other, and needs `topic` on every push. Nothing checks that a holder of the secret answers at the `base_url` it names, so the secret is for the operator's own servers and is never handed to a stranger.

A server that cannot get a key retries with growing gaps between attempts, never on every forward, and writes to its log what failed and what to check.

### 4.2 App → relay

```
POST /relay/v1/devices                                  // registration. no auth
  { "device_id":"dev_<uuid>", "platform":"ios"|"android"|"macos", "push_token":"...", "app_version":"1.0.0" }
→ 201 { "device_token":"dv_...",                        // returned ONCE, on first registration only
        "account_join_token":"aj_...",                  // create path only. absent on a join
        "account_id":"acc_...",
        "tier":"free"|"relay"|"hosted",
        "caps":{ "devices":5, "critical_topics":2, "p4_daily":50, "history_days":7 },
        "packs":[ { "id":"pro", "expires_at":null } ] }
→ 429 {"code":42901,"http":429,"error":"rate limited"}  // no bearer, over the account-creation limit

PATCH  /relay/v1/devices/{device_id}                     // re-register: new push token, new app version
  Authorization: Bearer dv_...
  { "push_token":"...", "app_version":"1.0.1" }
→ 200 { "account_id":"acc_...", "tier":"...", "caps":{...}, "packs":[...] }

POST   /relay/v1/devices/{device_id}/subscriptions
  Authorization: Bearer dv_...
  { "topic_hash":"sha256hex" }                         // which hash: §3.1
→ 204

DELETE /relay/v1/devices/{device_id}/subscriptions/{topic_hash}
  Authorization: Bearer dv_...
→ 204

POST   /relay/v1/devices/{device_id}/tokens                 // add or replace one push token
  Authorization: Bearer dv_...
  { "kind":"apns"|"fcm"|"la_start"|"la_update",
    "token":"...",
    "activity_id":"...",                                    // required when kind is la_update, rejected otherwise
    "incident_id":"inc_9a8b7c" }                            // la_update only, optional
→ 204

DELETE /relay/v1/devices/{device_id}                        // release this device from its account
  Authorization: Bearer dv_...
→ 204

DELETE /relay/v1/devices/{device_id}/tokens/{kind}          // drop every token of that kind
DELETE /relay/v1/devices/{device_id}/tokens/{kind}/{activity_id}
  Authorization: Bearer dv_...
→ 204

GET    /relay/v1/packs
  Authorization: Bearer dv_...
→ 200 { "packs":[ { "id":"pro", "expires_at":null } ], "checked_at":1759812345 }

POST   /relay/v1/packs/refresh                          // ask the relay to read the store again
  Authorization: Bearer dv_...
→ 200 { "confirmed":true,  "checked_at":1759812345,
        "tier":"free", "caps":{...}, "packs":[ { "id":"pro", "expires_at":null } ] }
→ 200 { "confirmed":false, "checked_at":1759700000,     // the store could not be read
        "tier":"free", "caps":{...}, "packs":[] }
→ 429 {"code":42901,"http":429,"error":"rate limited"}
```

**A device has a list of tokens, not one.** `apns` and `fcm` are the alarm token, one per device, chosen by the device's platform: `apns` on `ios` and `macos`, `fcm` on `android`. `la_start` is the iOS push-to-start token for Live Activities, one per device. `la_update` is the update token of one running Live Activity, so there is one per `activity_id`. Android and macOS have no Live Activity tokens. A `POST` of `la_start` or `la_update` for a `macos` device answers `400 {"error":"invalid request"}`.

`POST` is a replace, not an append. A second `POST` with the same `kind` and `activity_id` overwrites the stored token and its `incident_id`. Since `apns`, `fcm` and `la_start` have no `activity_id`, a device can only ever hold one of each.

**Backward compatible.** `POST /relay/v1/devices` and `PATCH /relay/v1/devices/{device_id}` still take `push_token` and still work unchanged. The server stores that token as kind `apns` on an iOS or macOS device and kind `fcm` on an Android one. An app that never calls `/tokens` behaves exactly as it did in 1.1.0 and gets alarm pushes with no Live Activity.

`incident_id` on an `la_update` token is how the server finds the right activity when an incident changes state. Without it the server can still start activities but cannot update or end them, so send it.

**Three secrets, three jobs.** `tk_` (§1.2) is a publish token. It goes to Uptime Kuma, a cron job, a CI pipeline, anywhere outside the user's control, and it can only publish to one topic. `dv_` is the device's own secret. It manages topics, subscriptions and incidents, and it never leaves the app. Never send `dv_` to an alerting source and never publish with it.

`aj_` is the account join token. It is minted when an account is created, returned once alongside `device_token`, re-minted on demand by `POST /v1/account/join-token` (§3.7), and it authorises one thing: attaching a new device to that account. It is account-scoped, so revoking it touches no device and removing a device breaks no future join. It is not `account_id`, which is returned on every registration and is not a secret. It never publishes and it never manages a topic.

**Creating an account is rate limited.** A `POST /relay/v1/devices` with no `Authorization` header is limited to 20 calls per rolling 60 seconds and 200 per UTC day for one client address (§1.8 says which address). Over either answers `429 {"code":42901,"http":429,"error":"rate limited"}` and creates nothing. The limits are wide because phones on one mobile network often share an address. A call that carries a `dv_` or an `aj_` is not counted.

**Accounts.** Registration with an unknown `device_id` creates an anonymous account and links the device to it. The account is the owner of topics, subscriptions, caps and billing; the device is one of possibly several handsets attached to it. PRD §6.9 requires many devices per account before teams ship, and PRD §7 caps the *number of devices*, which only an account can count.

An account can also carry a human identity, which is what §3.7 is for. Signing up on a device writes an identity against the account that device already has, so no topic, token or subscription moves. Signing in on a device whose own account already holds content asks the person to merge or start fresh. Identities are Sign in with Apple and Google. There is no email or password on any tier.

**Caps are per account, not per device.** `caps.devices` is how many handsets the account may register. `caps.critical_topics` and `caps.p4_daily` are counted across the whole account. `caps.p4_daily` counts heads-ups per UTC day. A heads-up is a priority-4 message, or a priority-5 message on a topic whose `critical` switch is off. Two things count: a heads-up published on the account's own server (§1.7), and a `p4`, or a `p5` with no `incident_id`, relayed to it (§4.1). Nothing else counts, so an alarm never does. The cap keeps the name `p4_daily`. A registration that would exceed `caps.devices` returns `429 {"error":"cap","cap":"devices"}` and issues no token.

**`critical_topics` counts topics with the critical switch on.** Not subscriptions, not topics in total. A watchdog topic (§4.6) is not counted. It is enforced in two places, each answering `429 {"error":"cap","cap":"critical_topics"}`:

| Where | When |
|---|---|
| `POST /v1/topics` (§3.1) | the new topic is created with `critical: true` |
| `PATCH /v1/topics/{name}` (§3.1) | the patch flips `critical` from `false` to `true` |

Subscribing is not one of them. A subscription does not change how many topics the account
has the switch on for, so counting them there contradicted the rule above. A topic is already
capped when it is created or when its switch is flipped on, so there is no way around the cap.

Turning a topic's switch off frees a slot at once. Deleting a critical topic frees one too.

The app shows this as "N of M topics used", where N is the count of the account's topics with the switch on and M is `caps.critical_topics`. Both numbers come from data the app already holds, so it never hardcodes either.

**The numbers.**

| Cap | `free` | `relay` | `hosted` |
|---|---|---|---|
| `devices` | 5 | 5 | 5 |
| `critical_topics` | 2 | `null` | `null` |
| `p4_daily` | 50 | 1000 | 1000 |
| `history_days` | 7 | 90 | 90 |

`null` means no limit. A client that does not understand `null` must treat it as no limit, never as zero.

**`devices` is the same on every tier on purpose.** The cap never stopped anyone from using a second handset, because a second handset can register its own account and go on working. It only made that path uglier, and because `p4_daily` is counted per account, it paid a heavy user to split into two accounts and collect twice the quota. The field stays in the response so a later team tier can move it without a contract change.

**A self-hosted server has no caps, no tiers and no billing.** It is never sent a tier, it never enforces one, and no plan exists on it. This is permanent, not a v1 limitation. The relay is the only place a plan lives.

These are launch guesses, set by gut and adjusted from relay metrics after 30 days. One rule is not a guess and never changes: **no tier caps the alarm.** There is no cap on incidents opened, on repeats, or on how long a critical alarm rings. Plans cap the things a team needs, not the thing one person came for.

**`history_days` is a retention window, not a display hint.** On a `relay` or `hosted` server, incidents and messages older than the account's window are deleted on a schedule (at least once an hour) and are never returned by `GET /v1/incidents` (§3.2) or `GET /{topic}/json` (§2) in the meantime. An incident in state `open` or `acked` is never deleted, whatever its age, and neither are its messages; the window applies to `closed` and `expired` incidents and to messages with no incident. When a plan lapses the window shrinks to the free value and the next run prunes to it. The app shows the same window on the free tier and shows everything it holds on a paid tier: the phone keeps its own copy, so an upgrade reveals rows the server may already have deleted. `history_incidents` was removed in 1.16.0; a client that still reads it must treat its absence as no limit. A self-hosted server keeps whatever it keeps, is never sent a tier, and never deletes anything because of a cap. Delivery receipts (§4.7) follow the same window, counted from `accepted_at`.

**Ring until acked has no cap field.** The app offers the "no limit" option when `tier != "free"` and disables it otherwise. The ring ceiling itself is the server's `max_ring_s` config, which the account holder owns.

**Packs.** A pack is an add-on an account holds beside its tier. `packs` lists the packs the account holds at the moment of the response, and is `[]` when it holds none. `id` is the pack's name. `expires_at` is epoch seconds, or `null` when the pack has no end date. A client reads `packs` and never infers a pack from `tier`. It treats an `id` it does not know as absent. The only pack is `pro`. No route in this contract asks for it: the weekly check (§4.5) goes by the tier, and the app reads `packs` to unlock features that are built into the app.

A pack belongs to the account, so every device on it holds the pack. Nothing in this contract says how a pack is bought, what it costs or how long it lasts. A pack can reach an account from a store purchase (§4.3), from a grant by the relay's operator, or from the relay's own configuration, and `packs` reports the result without saying which.

`GET /relay/v1/packs` answers from what the relay holds and never calls the store.

**`POST /relay/v1/packs/refresh` reads the store inside the request.** An app calls it after a purchase or a restore, so nobody waits for a webhook. It reads three sets of customer ids: the caller's own `account_id`, every billing id already linked to that account, and the `account_id` of every account that was merged into it. Reading the account's own id is what links a first purchase that has produced no webhook yet. Limited to 6 requests per 60 seconds per account.

**`confirmed` describes that read and nothing else.** It is `true` when every one of those ids was read successfully in this call. A customer the store has never seen is a successful read with nothing on it, unless the relay holds a paid tier or a pack for that id (§4.3). It is `false` when any read failed, and on a relay that does not read the store (§4.3) it is always `false`. Either way `tier`, `caps` and `packs` are what the account holds when the call returns, from every source. So `confirmed` is not a statement about `packs`: an account can hold a pack by grant when the store lists none.

| `confirmed` | the pack is in `packs` | What a client may conclude |
|---|---|---|
| `true` | yes | the account holds it |
| `true` | no | the store was read and the account holds it from no source |
| `false` | yes | the account already held it. The store could not be asked |
| `false` | no | nothing. The store could not be asked. Keep what was showing and ask again later |

A client must never read `"confirmed":false` with an empty list as "no pack", and must never tell a buyer that a purchase failed because of it.

**`checked_at`** is the oldest successful store read among the account's billing ids, in epoch seconds: how old the stalest part of the answer is. It is `null` when no billing id of the account has ever been read successfully, which includes an account with no billing id. `"confirmed":true` with `"checked_at":null` is therefore a real answer: the store was asked now and knew nothing.

**A self-hosted server is not involved.** A phone connected to a self-hosted server still registers with the relay, still has an account there, and reads its packs from the relay like any other phone. Its server is never told.

**`device_id` must survive a reinstall.** The app generates it once and stores it where deleting the app does not. Losing it orphans the account, silently breaks every webhook the user configured, and detaches a live subscription from its purchase.

| Platform | Where | Survives |
|---|---|---|
| iOS, account | Keychain, `kSecAttrAccessibleAfterFirstUnlock`, iCloud Keychain sync **on**, service `app.critalarm.account` | reinstall, a new iPhone, and every other device on the same Apple ID |
| iOS, device | Keychain, `kSecAttrAccessibleAfterFirstUnlock`, iCloud Keychain sync **off**, service `app.critalarm.device_identity` | reinstall and device-to-device transfer, on that handset only |
| Android | `SharedPreferences` with `android:allowBackup="true"` | reinstall, when the user has Android backup on |

**Two Keychain items on iOS, not one.** The synced item holds `account_id` and the account join token. The unsynced item holds this handset's `device_id` and its `dv_` token. One synced item holding all four makes an iPad restore the iPhone's `device_id`, which puts two handsets on one `devices` row, and each one overwrites the other's push token on registration. Whichever registered last is the only one that rings. Changing `kSecAttrSynchronizable` on an existing install needs a read with `kSecAttrSynchronizableAny` first, because the attribute is part of the lookup, so flipping it without that read makes the old item invisible and orphans the install.

**Store `device_token` in the same place, with the same lifetime.** This is the rule that matters, and it is easy to get wrong in a way that bricks a phone. If the `device_id` outlives the `dv_` token, the app re-registers an id the server already knows, cannot present the token the server demands, and is locked out for good. Whatever holds one must hold the other, so that they are both there or both gone.

Android does not use Keystore-backed storage here, which is a change from 1.3.0 and deliberate. Keystore keys are destroyed on uninstall while Android's auto-backup restores the encrypted blob, so the restored bytes have no key left to decrypt them and the read throws. Encrypting the token at rest is not worth trading for a credential that cannot be read back. App-private storage is not readable on an unrooted device, and the token is scoped to one account's alerts.

**Registering a `device_id` the server already knows.**

| Request | Result |
|---|---|
| valid `dv_` for that device | `200`, push token and `app_version` updated, `account_id`, `tier` and `caps` returned. No `device_token` field, because the caller already holds it. |
| no token, wrong token, or another device's token | `401`. No second token is minted. |

The `200` case is the same work as `PATCH /relay/v1/devices/{device_id}`, and an app that already holds a token should send the `PATCH`. `POST` accepts it so that a retry after a dropped response does the right thing instead of failing.

A client must never read `device_token` as an empty string and store it. The field is absent on this path, not blank.

**Joining an account that already exists.**

```
POST /relay/v1/devices
  Authorization: Bearer aj_...
  { "device_id":"dev_<uuid>", "platform":"ios", "push_token":"...", "app_version":"1.0.0" }
→ 201 { "device_token":"dv_...",                        // this handset's own token
        "account_id":"acc_...",                         // the account the aj_ belongs to
        "tier":"...", "caps":{...}, "packs":[...] }
```

A `device_id` the server has never seen, presented with a valid `aj_`, joins that account instead of creating a new one. The same request with no bearer creates a new anonymous account, which is what every existing client does and which does not change. An `aj_` matching no account answers `401`. A join that would exceed `caps.devices` answers `429 {"error":"cap","cap":"devices"}` and issues no token.

The registration response carries `account_join_token` only when the call created the account. A join never returns one, because the caller already holds it.

**Releasing a device.**

```
DELETE /relay/v1/devices/{device_id}
  Authorization: Bearer dv_...
→ 204                                                   // the device row, its push tokens and its subscriptions are gone
→ 401                                                   // wrong token, or another device's token
→ 404                                                   // unknown device_id
```

Deleting a device never deletes the account, its topics or its `tk_` tokens, even when it was the last device. The account stays reachable through `aj_` or through sign-in. Two things need this route: signing out has to release the device server-side, or the handset holds a `device_id` the server knows with no token to prove it owns it and is locked out for good; and the iOS two-item migration has to retire the shared row that an iPhone and an iPad were both using, or that row lingers holding one of their push tokens and rings the wrong phone.

Deleting a device also removes its watch (§4.6) and its delivery receipts (§4.7).

Signing in is the recovery path for a lost token (§3.7). Someone who signs in on a replacement handset gets a new `device_id` and a new `dv_` attached to the account their identity points at. The storage rule above is still what keeps that path rare, because it is the only path back for someone who never signed up.

### 4.3 RevenueCat → relay

```
POST /webhooks/revenuecat
Authorization: Bearer <shared secret from RevenueCat dashboard>
```

Body is RevenueCat's webhook event. `app_user_id` is **looked up** to find the account it belongs to. The app sets it to the `account_id` right after registration, so for an account that has never merged the two are the same string, but the server resolves it through its own record rather than treating it as a primary key. That record survives a merge: after account A folds into B, a webhook for A's old `app_user_id` lands on B.

An account may hold more than one `app_user_id`, because a merge brings both sides' subscriptions with it. Tier is then the **highest live entitlement** across them, never the last event to arrive. Without that rule, one lapsed subscription downgrades an account somebody else is still paying for.

**An event carries no answer. It names the customers to read.** Those are `app_user_id` and, on a transfer, every id in `transferred_from` and `transferred_to`. An event with no `app_user_id` is accepted when it names a customer in one of the other two fields. The relay keeps the id of every event, and an id it has already seen triggers nothing, because events are retried.

**One read decides the tier and the packs.** For each named customer that resolves to an account, the relay reads that customer's active entitlements from RevenueCat and writes both results from that one list, in one write: the tier the customer pays for, and the packs (§4.2). An entitlement the relay's configuration maps to a tier counts toward the tier. One it maps to a pack gives that pack. Nothing else in the event is used. Its type, its expiry and the entitlements it names decide nothing, so an event cannot be applied twice and cannot be applied out of order, and an `EXPIRATION` that overtakes a renewal changes nothing the list does not show. A purchase, a renewal, an expiry, a refund, a cancelled renewal and a transfer all end the same way: the entitlement is on the list or it is not. An expiry of a pack cannot lower a tier, and an expiry of a tier cannot remove a pack. The write changes the resolved account, so every device under it changes in one write, and an account with several `app_user_id`s holds the union of their packs.

**Reads for one customer never cross.** At most one read per `app_user_id` runs at a time. A trigger that arrives while one is running starts no second read and causes exactly one more after it. Every read takes a number when it starts, one higher than the last number given for that customer, and its result is written only if that number is higher than the number of the last result written. A read that finishes after a newer one has been written writes nothing. This holds for every read, whatever started it: a webhook, a retry, `POST /relay/v1/packs/refresh` (§4.2) or the daily read of every known customer.

A billing failure is not an expiry. RevenueCat keeps an entitlement on the list while a payment is being retried, and the relay keeps the tier and the packs for as long as it is listed. Crit Alarm is an alarm, and a card that failed on a Tuesday is not a reason to stop ringing.

**When a read fails, nothing changes.** The tier, the packs and their timestamps stay as they were. The relay tries again after 1, 5, 15 and 60 minutes, then leaves it to the daily read. A failed read never lowers a tier and never removes a pack. A customer RevenueCat has never seen is a successful read with an empty list, with one exception. When the relay holds a paid tier or a pack for that customer id and RevenueCat answers that it does not know the id, the read counts as failed: nothing changes and it is retried. A relay pointed at the wrong store project would otherwise read every paying customer as unknown and take every plan away.

An entitlement the configuration does not name is logged. A read that contains one may still raise a tier or add a pack, and may not lower a tier or remove a pack.

**A relay that does not read the store.** Reading needs a RevenueCat API key and a setting that switches reading on. A relay without both starts and runs. It applies each event to the tier directly, as every version before 1.18.0 did: never an event it has already applied, never an event older than the last one applied for that `app_user_id`, and never a lower tier for an event that only reports a payment problem. Such a relay gives and removes no pack because of a purchase.

Using `device_id` here would attach the purchase to a handset. A reinstall or a second handset would then leave the server with two records for one paying person and no way to join them.

### 4.4 Internal stats

```
GET /relay/v1/internal/stats
GET /relay/v1/internal/stats?by=key
Authorization: Bearer <STATS_KEY>
→ 200 (Cache-Control: no-store)
→ 400 {"error":"invalid request"}          // ?by= anything other than key
→ 401 {"error":"unauthorized"}             // missing or wrong key
→ 404 {"error":"Not found"}                // self-hosted mode, or no STATS_KEY set
```

Not public. It is for the operator of a relay, not for apps and not for
servers. It is never cached, it carries no topic names, no message text and no
account ids, and it is not served at all by a self-hosted server. The key comes
from the `STATS_KEY` environment variable. There is no other way to reach it,
and an unset `STATS_KEY` leaves the route unmounted.

**Body.**

```json
{
  "totals": { "pushes_delivered": 41230, "alarms_rung": 8801, "acks": 8120, "incidents_opened": 8611, "checks_sent": 2210, "checks_received": 1984 },
  "servers_total": 214,
  "devices_active_7d": 963,
  "days": [
    { "day": "2026-09-13", "pushes_delivered": 612, "alarms_rung": 130, "acks": 121, "incidents_opened": 128, "checks_sent": 31, "checks_received": 28 }
  ]
}
```

`totals` is lifetime. `days` is the last 30 days, newest first, UTC, and only
days that have counts appear. `servers_total` is how many distinct relay keys
have been issued. `devices_active_7d` is how many devices have a `last_seen`
inside the last 7 days.

**Counters are written when something happens, never worked out on read.** Each
row is keyed by `(day, relay_key, metric)`, where `day` is a UTC `YYYY-MM-DD`
and `relay_key` is the sha256 hash of the relay key. Work a relay does for its
own hosted accounts has no relay key and is stored under the literal
`local`.

| Metric | Incremented when |
|---|---|
| `pushes_delivered` | One alarm push that APNs or FCM accepted with a 2xx. A refused push, a 410 or a provider timeout adds nothing. Live Activity pushes are not counted. |
| `alarms_rung` | An `open` or a `reopen` forwarded through `POST /relay/v1/push`, or opened locally. `repeat`, `p4`, `p5`, `close` and `expire` are not alarms. |
| `acks` | An incident acknowledged through `POST /v1/incidents/{id}/ack`. |
| `incidents_opened` | An `open`. A `reopen` is a new alarm on an incident that already exists, so it is not a new incident. |
| `checks_sent` | One weekly check push (§5.4) that APNs or FCM accepted. Not counted in `pushes_delivered`. Stored under `local`. |
| `checks_received` | One check round answered by a receipt while the round was open (§4.5). |

**`?by=key`** adds a `keys` array for abuse review, one entry per relay key,
busiest first:

```json
{
  "keys": [
    { "relay_key": "sha256hex", "zeroed": false,
      "totals": { "pushes_delivered": 900, "alarms_rung": 300, "acks": 280, "incidents_opened": 295 },
      "days": [ { "day": "2026-09-13", "pushes_delivered": 40, "alarms_rung": 12, "acks": 11, "incidents_opened": 12 } ] }
  ]
}
```

**Zeroing a key.** A key that is flooding the relay is excluded from
`totals`, `days` and `servers_total` without losing its history:

```
critalarm stats zero-key rk_...        # the key the server was issued
critalarm stats zero-key <sha256hex>   # or the hash this endpoint prints
```

Its counter rows stay in the database and it keeps its own entry under
`?by=key` with `"zeroed": true`, so an operator can still see what it did.
Zeroing does not revoke the key. `POST /relay/v1/push` keeps working for it.

**Deleting an account.** The same erase as `DELETE /v1/account` (§3.7), for a deletion request that arrives by email:

```
critalarm account delete acc_...              # by account id
critalarm account delete --email <address>    # by the sign-in email
```

It prints what it removed as counts. It does not check for a live incident, because the operator is acting on a written request. An unknown id or address exits non-zero and deletes nothing. It deletes cancel answers the same way `DELETE /v1/account` does.

**Reading cancel answers.** The answers people send when they cancel (§3.9):

```
critalarm cancel-answers [--since YYYY-MM-DD]
```

It prints the number of answers, then a count per reason, busiest first, then every answer that has text, newest first: the UTC date, the reason, the platform, the app version and the text on one line inside JSON quotes. It prints no account id. `--since` keeps answers first stored on or after that UTC date. A bad date exits non-zero and prints the usage line.

**Counting what the server holds.** For the operator, who cannot read the app's analytics
because they are off by default:

```
critalarm counts [--json]
```

It opens the database read-only, writes nothing and runs no migration. It prints one line per
number, as `<name> <count>`, in a fixed order. `--json` prints one object with the same names
as keys. The numbers:

| Name | Counts |
|---|---|
| `accounts.by_tier.<tier>` | accounts that are not merged into another, per tier |
| `accounts.created.<YYYY-MM>` | accounts created per UTC month |
| `devices.by_platform.<platform>` | devices per platform |
| `accounts.device_seen_7d`, `accounts.device_seen_30d` | accounts with a device whose `last_seen` is inside that many days |
| `accounts.topics.<n>` | accounts holding n topics: `0`, `1`, `2`, `3_plus` |
| `accounts.critical_topics.<n>` | accounts holding n topics with the critical switch on: `0`, `1`, `2`, `3_plus` |
| `accounts.with_message` | accounts with at least one stored message that is not a test alarm (titled `Crit Alarm test`, §3.3) |
| `accounts.only_test_messages` | accounts whose stored messages are all test alarms |
| `accounts.with_incident`, `accounts.with_acked_incident` | accounts with at least one stored incident, and with at least one that was acknowledged |
| `accounts.with_identity` | accounts holding a sign-in identity |
| `accounts.p4_peak.<band>` | accounts by their highest heads-up count on one UTC day still stored: `1_4`, `5_24`, `25_49`, `50_plus` |
| `relay_servers` | relay keys that are not `legacy` |
| `pack_grants.<pack>` | operator grants per pack |
| `topics.with_heartbeat` | topics with a heartbeat (§3.10) |
| `devices.watching` | devices with the watchdog on (§4.6) |

It prints no account id, device id, topic name, token, email or message text. A line whose
count is zero is printed with `0`. Because the command runs no migration, a line whose table
does not exist yet in that database is left out, so `topics.with_heartbeat` and
`devices.watching` appear only on a server built with §3.10 and §4.6. In `selfhosted` mode only
`topics.with_heartbeat` is printed, because a self-hosted server holds no accounts.
Any argument other than `--json` exits non-zero and prints the usage line.

### 4.5 Weekly check

```
PUT    /relay/v1/devices/{device_id}/check
  Authorization: Bearer dv_...
  { "enabled":true }
→ 200 { ...check }
→ 403 {"error":"tier","tier":"hosted"}                  // enabling on a tier that does not get the check

GET    /relay/v1/devices/{device_id}/check
  Authorization: Bearer dv_...
→ 200 { "enabled":true,
        "state":"waiting"|"received"|"missed_once"|"missed_repeatedly"
               |"token_refused"|"no_token"|"off",
        "reason":null|"tier"|"disabled",
        "misses":0,
        "last_sent_at":1759800000, "last_received_at":1759800004,
        "next_due_at":1760404800, "notice_after":1761096000 }

POST   /relay/v1/devices/{device_id}/checks/{check_id}/receipt
  Authorization: Bearer dv_...
  { "attempt":1, "received_at":1759800004 }             // both optional
→ 200 { "counted":true, "next_due_at":1760404800, "notice_after":1761096000 }
→ 404 {"error":"not found"}                             // no such check for this device

GET    /relay/v1/devices/{device_id}/checks[?limit=20]
  Authorization: Bearer dv_...
→ 200 [{ "id":"rnd_81f0", "opened_at":1759800000, "closes_at":1759886400,
          "closed_at":1759800004, "attempts":1,
          "result":"received"|"missed"|"refused"|"skipped",
          "attempt_received":1, "receipt_at":1759800004, "device_received_at":1759800004,
          "late_receipt_at":null, "reason":null }]
```

Once a week the relay sends an enrolled device a push that shows nothing (§5.4), and the app answers with a receipt. The check is never an alert: it carries no title, no body and no sound, it opens no incident, and the app shows nothing when it arrives.

All four routes take the device's own `dv_`, and each reaches that one device's data. Another device's token answers `404`, as on every device route, including another device on the same account.

**What a counted receipt shows, and what it does not.** It shows that something holding this device's `dv_` received this round's push and reached the relay while the round was open. So the push token was live and the push provider accepted a push for it. It does not show that the app was woken in the background: the relay cannot see what state the app was in. It does not show that an alarm would ring. An alarm travels as an alert, at a higher priority, with a sound, and depends on notification permission and on settings the check never touches. It does not show that a publish reaches the relay either: the relay starts the check itself and sends it straight to the phone, so nothing on the publishing side is exercised. Only a real publish covers those, and `POST /v1/test` (§3.3) is one. A client must not present an answered check as proof that alarms work.

**Enrolling.** A device is sent checks only after `PUT` with `"enabled":true`, and only while its account's tier is `hosted` (§4.2). `free` does not get the check. Neither does `relay`: it has the same caps as `hosted`, but it is not the Hosted plan. No pack is needed and no pack is enough: an account on `free` that holds `pro` gets no check. `PUT` with `"enabled":true` on any tier but `hosted` answers `403 {"error":"tier","tier":"hosted"}` and changes nothing, including for a device that is already enrolled. A client decides whether to offer the check from `tier` and never from `packs`. `"enabled":false` stops them and always answers `200`. A device that never calls this route is never sent a check. The first round opens within 24 hours of enrolling.

**When the tier changes.** The relay reads the account's tier each time a push of a round comes due, and once more just before it sends. From the moment the account is not `hosted`, no check push is sent to its devices. The device stays enrolled: `GET .../check` answers `"enabled":true` with `state` `off` and `reason` `"tier"`, and `misses`, `last_sent_at` and `last_received_at` keep their values. A round that was open is not closed at that moment, and a receipt for it still counts. If the round has a push left to send, the relay closes it as `skipped` with `reason` `"tier"` when that push comes due. If it has none left, it closes as it would have anyway. While the account stays off `hosted`, each round that comes due is written as `skipped` with `reason` `"tier"` and nothing is sent. When the account is `hosted` again the device needs no new `PUT`: its rounds go on from the next one due, on the schedule it already had. The tier is the one §4.3 last wrote. A store read that fails lowers no tier, and a payment that is being retried is not an expiry, so neither stops a check.

**A phone on a self-hosted server gets no weekly check.** The check goes by the tier of the phone's account on the relay, `hosted` is the only tier that gets it, and no plan is sold for a self-hosted server (§4.2). Holding the `pro` pack changes nothing. The relay cannot see which server a phone is connected to, so the app keeps its half of the rule: while it is connected to a self-hosted server it does not offer the check and does not send `"enabled":true`.

**A round.** A round opens when the relay reaches the device, and at that moment the relay fixes the round's close time: 24 hours later, by the relay's clock. It is returned as `closes_at` and never changes. A round is up to three pushes: one when it opens, one 6 hours later and one 18 hours later. They carry the same `check_id` and an `attempt` of 1, 2 or 3. The first counted receipt ends the round and no further push is sent. After its first round each device has a fixed moment in the week, which the relay derives from the `device_id` to spread its load, and rounds are 7 days apart. The second round opens at the device's first fixed moment that is at least 3 days after the first round opened, so the gap between the first two rounds is 3 to 10 days. Two devices may have the same moment. `next_due_at` is when the next round is due.

**When more devices are due than the relay sends at once, the oldest due goes first and none is skipped.** A round can therefore open later than `next_due_at`. It is never dropped for being late, and it runs for its own 24 hours from the moment it opens.

**An attempt is recorded before it is sent.** If the relay restarts, an attempt on record counts as sent and is not sent again, and the next attempt goes at its normal time. A round can therefore have fewer than three pushes reach the provider. It never gets a repeat because of a restart. A device may still receive the same push twice. Both copies carry the same `check_id`, one receipt answers both, and a client must treat a second copy as harmless.

**A closed round stays closed.** A round closes when a receipt is counted or when the relay's clock reaches `closes_at`, and its `result` is written once. Nothing reopens it: not a late receipt, and not a change to the relay's clock.

**The receipt.** `check_id` is in the push and nowhere else. No route returns it, and the list of rounds names each round by a different id. A receipt counts when it reaches the relay while its round is open, by the relay's clock, and the response says `"counted":true`. A round that closed as `missed` stays `missed`: a receipt that arrives after the close is recorded in `late_receipt_at`, answers `"counted":false`, and changes no result. Sending the same receipt twice gives the same answer both times and changes nothing the second time.

`received_at` and `attempt` are notes. `received_at` is the device's clock when the push arrived. The relay stores it as `device_received_at` and uses it for nothing: it never reopens a round and never moves a receipt into one. `attempt` is stored as `attempt_received` only when it is a whole number from 1 to the number of attempts the relay has on record for that round. Any other value, or none, is stored as `null`. Neither field can make a receipt count or stop it counting, and neither can cause an error.

**`result` of a round.**

| Value | Meaning |
|---|---|
| `received` | a receipt reached the relay while the round was open |
| `missed` | APNs or FCM accepted at least one push of the round, and it closed with no receipt |
| `refused` | APNs or FCM refused the device's push token. No receipt was possible |
| `skipped` | the round ended without an answer being owed: `reason` is `"tier"`, `"no_token"`, `"disabled"`, `"held"` or `"unsent"`. With the first three, the `hosted` tier, the push token or the enrolment went away before the round could finish, and pushes may already have gone out (`attempts` says how many). `"held"` means every push of the round was held back because alarms were going to the device, so none was sent. `"unsent"` means the relay could not hand any push of the round to APNs or FCM, because the provider was failing or the relay was not running. Not counted as a miss. A round that a relay closed before 1.19.0 may carry `"pack"`, and it stays as written |

**`state`.** It reports what happened to the last rounds and makes no claim about the phone.

| Value | When |
|---|---|
| `waiting` | enrolled, and no round has closed yet |
| `received` | the last closed round was `received` |
| `missed_once` | the last closed round was `missed`, and the one before it was not |
| `missed_repeatedly` | the last two or more closed rounds were `missed` or `refused` |
| `token_refused` | the last closed round was `refused`, and the one before it was not |
| `no_token` | the relay holds no push token for the device |
| `off` | not enrolled (`reason` `"disabled"`), or enrolled on an account whose tier is not `hosted` (`reason` `"tier"`) |

`misses` is how many closed rounds in a row were `missed` or `refused`. `skipped` rounds change nothing.

**A `reason` a client does not know is no reason.** `off` is still off and `skipped` is still skipped, and the client shows nothing more for it. 1.18.0 sent `"pack"` where this version sends `"tier"`.

**Fields with nothing to report are `null`.** `last_sent_at` and `last_received_at` are `null` until there is one. `next_due_at` and `notice_after` are `null` while `state` is `off`. When `misses` is already 2 or more, `notice_after` is the second at which the run of misses reached two, which is in the past.

**One missed round is a prompt to look, and nothing more.** iOS does not promise to deliver a background push and may hold one back to save power, so a single miss is weak evidence. A client shows `missed_once` on its reliability screen and raises nothing else. It raises a notice only at two rounds in a row: `misses` of 2 or more.

**A device must not rely on the relay to say that checks stopped arriving**, because the push that would bring the news is the thing that failed. `notice_after` is the second at which this device will have missed two rounds in a row if no check arrives from now on. A client stores it from this route and from every receipt response, and raises its notice by itself when its own clock passes that second with no check received since. The threshold is the same two rounds either way.

**When a device is released.** `DELETE /relay/v1/devices/{device_id}` (§4.2) removes the device's check state and its rounds with it. A round that was open at that moment ends without a result of `missed` and counts toward nothing. A device that registers again under a new `device_id`, which is what signing out does (§3.7), has no check state and no misses. It starts fresh and enrols again.

**When a device registers a new push token** (`PATCH /relay/v1/devices/{device_id}`, §4.2) while `misses` is above 0, it becomes due at once and its next round opens within 24 hours.

**Checks and alarms.** Three things the relay does. It never delays, reorders or alters an alarm push because of a check. It does not start a check for a device within 30 minutes after APNs or FCM accepted an `open`, `repeat` or `reopen` for that device. An alarm push the provider refused or that failed holds nothing. And it sends a check with no collapse id or collapse key, asks APNs not to store it, and gives it at most 6 hours to live on FCM (§5.4). This contract makes no promise about what APNs or FCM do with a check and an alarm that reach them together. The 30 minutes apply to every push of a round, not only the first. A push still held when the round closes is never sent. A round in which every push was held ends as `skipped` with `reason` `"held"`: alarms were reaching the device the whole time, which says more than a check would.

`GET .../checks` returns the device's rounds, newest first. `limit` defaults to 20 and stops at 200. The relay keeps a round for 90 days, whatever the tier. The route answers whatever the account's tier is today. A round that is still open is in the list with `"result":null` and `"closed_at":null`.

### 4.6 Server watchdog

A phone connected to a self-hosted server can ask the relay to ring it when that server stops
answering. The relay checks the server, and when the server has missed enough checks in a row
the relay opens an incident in its own incident engine and pushes it to the phone like any
alarm. The app makes no alarm of its own.

```
PUT    /relay/v1/devices/{device_id}/watch
  Authorization: Bearer dv_...
  { "base_url":"<the server's base_url>", "enabled":true }
→ 200 { ...watch }
→ 400 {"error":"invalid base_url"}           // breaks a rule of §4.1
→ 422 {"error":"server not registered"}      // no live relay key for that base_url
→ 422 {"error":"server not answering"}       // the first check failed
→ 429 {"code":42901,"http":429,"error":"rate limited"}   // over 6 enrolments in an hour

PUT    /relay/v1/devices/{device_id}/watch
  { "enabled":false }
→ 200 { "enabled":false }

GET    /relay/v1/devices/{device_id}/watch
  Authorization: Bearer dv_...
→ 200 { "enabled":true, "base_url":"<the server's base_url>",
        "state":"up"|"down"|"unknown",
        "misses":0, "last_checked_at":1765400000, "last_answered_at":1765400000,
        "incident_id":null }
→ 200 { "enabled":false }
```

All three take the device's own `dv_`. Another device's token answers `404`, as on every device
route.

**One watch per device.** A `PUT` with `"enabled":true` replaces the device's watch. `false`
removes it and always answers `200`. A device that never calls this route is never watched.

**Which servers.** The `base_url` must hold a live relay key (§4.1) that is not `legacy`. The
relay never calls a `base_url` that has not registered with it. The rules of §4.1 apply on
every check, not only at enrolment: `https`, a public host, public addresses only, no redirects.
A server that holds its key through the operator's registration secret on a private network
fails them and answers `422 {"error":"server not answering"}`.

**The check.** `GET {base_url}/v1/health` (§3.6), with a 10 second timeout. A `200` whose body
is `{"ok":true}` is an answer. Anything else is a miss: another status, a timeout, a TLS or DNS
failure, a redirect. The relay checks each watched `base_url` once a minute, once however many
devices watch it. Enrolling runs one check at once, and a miss answers `422`. When the relay
checked that `base_url` in the last 60 seconds, enrolling uses that result and makes no new
call. A device may make at most 6 `PUT` calls with `"enabled":true` in any rolling hour, and
answers `429` past that, so a device cannot use the relay to call a server over and over.

**When it rings.** After 5 misses in a row, `state` becomes `down` and the relay opens one
incident for each account with a device watching that `base_url`, through the same path a
priority-5 publish uses (§1.7). The incident sits on a topic the relay keeps for that account
and that `base_url`, with the critical switch on. The message carries
`"source":"watchdog"` (§1.6). The repeat loop, `max_ring_s`, the acknowledge and the desk
timer are the ones every incident has. The push goes to the devices of the account that watch
that `base_url`, and only those.

**Where the incident lives.** On the relay, not on the self-hosted server. The push's `server`
field is the relay's own `base_url`, so the app acknowledges at
`{relay base_url}/v1/incidents/{id}/ack` with its `dv_`, and reads it with
`GET /v1/incidents/{id}` there (§3.2).

**One alarm per outage.** While `state` is `down` the relay opens nothing more. One answer sets
`state` to `up` and `misses` to 0. An answer never acknowledges or closes the incident: the
person does that. A new outage after an answer rings again.

**When the relay is the one that cannot reach out.** In a minute where at least 3 watched
servers are checked and more than half miss, the relay counts no miss for any of them and
rings nobody. A relay that was not running for more than two minutes starts every watch's
`misses` from 0.

**What the relay learns.** Whether a `base_url` answers `/v1/health`, which needs no
credential and which anyone can ask. Any device may watch any registered `base_url`, and the
only effect is that its own phone rings when that server is down.

**The watchdog topic is not the account's.** It does not appear in `GET /v1/topics` (§3.1), it
cannot be published to, renamed or deleted through §3.1, and it does not count against
`caps.critical_topics`. Its incidents appear in `GET /v1/incidents` (§3.2) on the relay like any
other, are kept for `history_days` (§4.2) and are deleted with the account.

**Plans.** Every tier gets the watchdog, and no cap applies to it. A self-hosted server does
nothing new: it already answers `/v1/health`. A relay that serves §4.6 reports `watchdog` in
`features` (§3.4).

### 4.7 Delivery receipts

For each alarm, the relay keeps three times per device: when APNs or FCM accepted the push,
when the app received it, and when the app rang. The fourth time, "I'm up", is the incident's
`acked_at` (§3.2) on the server that owns the incident.

```
POST   /relay/v1/devices/{device_id}/alarms/{incident_id}/receipt
  Authorization: Bearer dv_...
  { "stage":"received"|"rang", "at":1765400004 }     // at optional
→ 200 { "counted":true }
→ 200 { "counted":false }                            // that stage was already recorded
→ 400 {"error":"invalid request"}                    // stage missing or unknown
→ 404 {"error":"not found"}                          // no alarm push for this incident reached this device

GET    /relay/v1/alarms/{incident_id}/delivery
  Authorization: Bearer dv_...
→ 200 { "incident_id":"inc_9a8b7c",
        "devices":[ { "platform":"ios", "current":true,
                      "accepted_at":1765400001,
                      "received_at":1765400004, "device_received_at":1765400003,
                      "rang_at":1765400005,     "device_rang_at":1765400004 } ] }
→ 403 {"error":"tier","tier":"hosted"}
```

**Which pushes.** An alarm push is an `open`, `repeat` or `reopen`, or a `p5` that carries an
`incident_id` (§4.1). The first one APNs or FCM accepts with a `2xx` for a device starts that
device's row for the incident and sets `accepted_at`. A refused push, a timeout and a push to a
device with no token set nothing. A heads-up and a state kind (`ack`, `close`, `expire`) never
start a row. One row per device per incident: a later repeat or a reopen changes nothing.

**Recording never touches the alarm.** The relay writes the row as soon as the send to that
device has returned, before a receipt can be expected. A write that fails is logged and loses
the row. It never delays, retries or changes a push.

**A receipt that comes before its row.** A phone can answer faster than the provider's reply
reaches the relay. A receipt `POST` that finds no row answers `404`, and the app tries again
after 10, 30 and 90 seconds, then stops.

**The receipt.** The app sends `received` when the push reaches it and `rang` when it starts
the alarm, each once. As in §4.5, the relay's clock decides. `received_at` and `rang_at` are the
relay's time when the receipt arrived. `at` is the device's clock, stored as
`device_received_at` or `device_rang_at`, and used for nothing. A receipt that repeats a stage
already recorded answers `"counted":false` and changes nothing. The body limit is 16 KiB, and a
body over it is read as a receipt with no `at`.

**A missing time claims nothing.** iOS may not wake the app for a push, and an app may be
stopped before it reports. A row with `accepted_at` and no `received_at` says the provider
accepted the push. It does not say the phone failed to ring.

**Who reads them.** Any device on the account, with its own `dv_`, for the devices of that
account. Rows of another account are never returned. `devices` is empty when the relay holds no
row for the incident. `current` marks the calling device. No route returns receipts to a topic
token.

**Plans.** The relay starts a row only while the device's account is on `hosted`. `GET` answers
`403 {"error":"tier","tier":"hosted"}` on any other tier. A receipt `POST` for an incident with
no row answers `404`, which is what a device on another tier gets.

**A phone on a self-hosted server gets no receipts.** Receipts go by the tier of the phone's
account on the relay, `hosted` is the only tier that gets them, and no plan is sold for a
self-hosted server (§4.2). The relay cannot see which server a phone is connected to, so the
app keeps its half of the rule, as for the weekly check (§4.5): while it is connected to a
self-hosted server it sends no receipt and does not show the timeline. The self-hosted server
itself is never involved.

**How long.** A row is kept for the account's `history_days` (§4.2) from `accepted_at`, and is
deleted by the same prune. It is deleted with its device (§4.2) and with the account (§3.7).

A relay that serves §4.7 reports `receipts` in `features` (§3.4).

---

## 5. Push payloads

### 5.1 APNs (iOS)

```
headers:
  apns-push-type:   alert
  apns-priority:    10
  apns-collapse-id: <incident_id>
  apns-expiration:  <now + max_ring_s>

payload (relay_content: none):
{
  "aps": {
    "alert": { "title": "Crit Alarm", "body": "Critical alert on prod — open to see details" },
    "sound": "alarm.caf",                                               // only on a critical topic
    "interruption-level": "time-sensitive",
    "mutable-content": 1,
    "content-available": 1,                                             // only on a critical topic
    "category": "INCIDENT"
  },
  "incident_id": "inc_9a8b7c",
  "topic": "prod",
  "server": "https://alerts.example.com",
  "kind": "open",
  "ring_until": 1757464200
}
```

**`topic` is the topic's name, on every alarm push.** It is the same name the alert body shows on a `relay_content: none` push, so it reveals nothing the notification does not. The app uses it to look up that topic's ring timers and critical switch when it schedules the local alarm chain. Added in 1.27.0; an older server leaves it out, and the app then falls back to its default timers.

**A watchdog alarm (§4.6) is an ordinary alarm push from the relay's own incident engine.**
Its `server` is the relay's `base_url`, its `topic` is the name of the relay's watchdog topic,
and nothing else in the payload differs. A phone connected to a self-hosted server receives it
from a server other than its own and must ring for it.

**`ring_until` is the last second the phone may ring for this incident on its own.** It is `opened_at + max_ring_s` in epoch seconds, and a `reopen` moves it to the new `opened_at`. It is on `open`, `repeat`, `reopen`, and on a `p5` that joins an open incident; a `p5` on a topic whose switch is off has no incident and carries `null`. A phone that silences an alarm without acknowledging it re-arms locally until this second and no later; after it, only a fresh push from the server may ring. Server time; a client allows a small margin and stops at whichever comes first of `ring_until` and an `expire`.

**iOS alerts are time-sensitive, never critical.** Apple turned the Critical Alerts entitlement down, and APNs rejects a critical payload from an app that does not hold it. So `"interruption-level"` is always `"time-sensitive"`, and the sound is the plain string `"alarm.caf"` rather than a critical sound object. When the sound is attached is unchanged: a priority-5 message on a topic whose `critical` switch is on, opening or joining an incident. The switch still decides that, and still decides whether Android rings through with a full-screen intent. Only the shape of the iOS payload changed.

**`content-available` is what makes the phone ring.** The iOS app schedules the alarm from its background-push handler, and iOS only calls that handler when the push carries `"content-available": 1`. A payload without it delivers a notification with a sound and no alarm. It goes out on the same pushes as the sound: a priority-5 message on a topic whose `critical` switch is on, opening or joining an incident. Everything quieter is left asleep, because waking the app costs battery and Apple throttles background pushes.

`relay_content: full` puts the real title/body in `alert` and drops `mutable-content`.

Category `INCIDENT` registers one action: `ACK` ("I'm up"), which calls `POST /v1/incidents/{id}/ack`.

**macOS gets the same alert.** A `macos` device's alarm pushes are this payload, byte for byte, to the same `apns-topic` (the bundle id the iPhone app uses). On a Mac the notification sound plays once and nothing in the payload changes that: the running Mac app plays the alarm itself when the push reaches it. No Live Activity push (§5.3) is ever sent to a `macos` device.

**State kinds reach macOS as a background push.** When an incident is acknowledged, closed or expires, a `macos` device gets:

```
headers:
  apns-push-type:   background
  apns-priority:    5
  apns-collapse-id: <incident_id>
  apns-expiration:  <now + 60>

payload:
{
  "aps": { "content-available": 1 },
  "incident_id": "inc_9a8b7c",
  "server": "https://alerts.example.com",
  "kind": "ack"|"close"|"expire"
}
```

It shows nothing and never rings. The Mac app stops any ringing for that incident and updates its menu-bar item. Apple may delay or drop a background push, so a Mac app that is ringing also reads the incident (§3.2) while it rings, and stops when the read says the incident is no longer open. An iPhone never gets this push: it hears state through the Live Activity update (§5.3).

### 5.2 FCM (Android)

```
{
  "message": {
    "token": "...",
    "android": { "priority": "high", "collapse_key": "<incident_id>", "ttl": "<max_ring_s>s" },
    "data": {
      "incident_id": "inc_9a8b7c",
      "server": "https://alerts.example.com",
      "kind": "open",
      "priority": "5",
      "ring_until": "1757464200",           // epoch seconds, as a string like every FCM data value
      "title": "...",                       // only when relay_content: full
      "body": "..."                         // only when relay_content: full
    }
  }
}
```

Data-only. The app builds the full-screen alarm notification itself.

A watchdog alarm (§4.6) reaches Android the same way: its `server` is the relay's `base_url`, and the app rings for it as §5.1 says.

**State kinds reach Android too.** When an incident is acknowledged, closed or expires, the server sends a data-only push with `kind` set to `ack`, `close` or `expire`, the same `incident_id` and `server`, no `priority`, no `title`, no `body`, `ring_until` absent, `collapse_key` the incident id and a `ttl` of 60 seconds. The app stops any ringing for that incident, cancels any local re-arm, and updates or removes its card. These pushes never ring and never post a new notification. They exist because an incident is handled on whichever device the user picks up, and every other device has to hear that. iOS gets the same information through the Live Activity update (§5.3), never as an alarm push.

### 5.3 Live Activity (iOS)

Live Activity pushes go to APNs on the Live Activity topic, which is the bundle
id with `.push-type.liveactivity` on the end. They are a second push, sent next
to the alarm push in §5.1, never instead of it. Android devices get none of this;
they hear state changes as the data-only kinds in §5.2.

**Start.** Sent when an incident opens, to the device's `la_start` token.

```
headers:
  apns-topic:       <bundle_id>.push-type.liveactivity
  apns-push-type:   liveactivity
  apns-priority:    10

{
  "aps": {
    "timestamp": 1757740800,
    "event": "start",
    "attributes-type": "CritAlarmIncidentAttributes",
    "attributes": {
      "incident_id": "inc_9a8b7c",
      "topic": "prod",
      "server": "https://alerts.example.com"
    },
    "content-state": {
      "state": "open",
      "title": "Database down",
      "opened_at": 1757740800
    }
  }
}
```

**Update and end.** Sent when the incident is acknowledged, reopened, closed or
expired, to the `la_update` token registered for that incident. `event` is
`update` for `open` and `acked`, and `end` for `closed` and `expired`.

```
headers:
  apns-topic:       <bundle_id>.push-type.liveactivity
  apns-push-type:   liveactivity
  apns-priority:    10

{
  "aps": {
    "timestamp": 1757740860,
    "event": "update" | "end",
    "content-state": {
      "state": "open" | "acked" | "closed" | "expired",
      "title": "Database down",
      "opened_at": 1757740800
    },
    "dismissal-date": 1757740860        // end only. when iOS removes the activity
  }
}
```

`attributes-type` and `attributes` are start only. iOS rejects them on an
update. `content-state` carries the same three fields every time, so the widget
reads one shape whatever happened.

A device with no `la_start` token gets no activity and no error. A device whose
activity has no `la_update` token keeps the activity on screen until iOS times
it out, because the server has nothing to send the end to. Neither case blocks
or delays the alarm push.

### 5.4 Weekly check

Sent by the relay to a device enrolled in §4.5. It shows nothing on either platform.

**APNs.** Sent to the device's `apns` token, the same token an alarm uses.

```
headers:
  apns-topic:       <bundle_id>
  apns-push-type:   background
  apns-priority:    5
  apns-expiration:  0

{
  "aps": { "content-available": 1 },
  "kind": "check",
  "check_id": "chk_5c1d",
  "attempt": 1
}
```

`aps` holds `content-available` and nothing else: no `alert`, no `sound`, no `badge`, no `category`. `apns-expiration` is `0`, which asks APNs to try once and not store the push. There is no `apns-collapse-id`.

**FCM.**

```
{
  "message": {
    "token": "...",
    "android": { "priority": "normal", "ttl": "21600s" },
    "data": { "kind": "check", "check_id": "chk_5c1d", "attempt": "1" }
  }
}
```

Data-only, at normal priority, with no `collapse_key`. High priority is kept for pushes that end in something the user sees.

**Why it is sent this way.** The relay keeps a check out of an alarm's way as far as it can from its own side: the check asks for no stored place on APNs, uses none of FCM's collapse keys, and merges with nothing. What a provider does with it after that is the provider's, and this contract promises nothing about it.

**What the app does with it.** It records the arrival time, sends the receipt (§4.5), and does nothing else. It posts no notification, plays no sound, starts no Live Activity and schedules no alarm. A build that does not know `kind: "check"` ignores the push, and the relay does not send one to a device that has not enrolled. The same push may arrive more than once, and the app answers each copy the same way.

There is no `server` field, no `title` and no `body`. The receipt goes to the relay the device registered with.

---

## 6. Versioning

- `/v1/` routes: additive changes only. Breaking changes → `/v2/`.
- ntfy-compatible routes: track ntfy's documented behaviour. If ntfy changes its message object, follow it.
- `GET /v1/info.version` is semver. App refuses servers with a major version it does not know.
