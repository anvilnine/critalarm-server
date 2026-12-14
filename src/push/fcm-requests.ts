import { signJwt } from "./jwt.js";
import type { PrivateKey, SenderDependencies } from "./types.js";

export interface FcmSenderOptions extends SenderDependencies {
  projectId: string;
  clientEmail: string;
  privateKey: PrivateKey;
  tokenUrl: string;
  timeoutMs?: number;
}

export interface FcmToken {
  value: string;
  refreshAt: number;
}

export function fcmTokenRequest(options: FcmSenderOptions, now: number, timeoutMs: number): Request {
  const assertion = signJwt(
    { alg: "RS256", typ: "JWT" },
    {
      iss: options.clientEmail,
      sub: options.clientEmail,
      aud: options.tokenUrl,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      iat: now,
      exp: now + 3_600,
    },
    options.privateKey,
    "RS256",
  );
  return new Request(options.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export function readFcmToken(body: unknown, now: number): FcmToken | null {
  if (typeof body !== "object" || body === null
    || !("access_token" in body) || typeof body.access_token !== "string"
    || !("expires_in" in body) || typeof body.expires_in !== "number") return null;
  return { value: body.access_token, refreshAt: now + body.expires_in - 60 };
}

export function fcmSendRequest(projectId: string, token: string, payload: Record<string, unknown>, timeoutMs: number): Request {
  return new Request(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
}
