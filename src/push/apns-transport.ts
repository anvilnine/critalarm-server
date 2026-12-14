import { connect, constants, type ClientHttp2Session } from "node:http2";
import type { ApnsEnvironment } from "./types.js";

export interface ApnsTransportResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

// The seam the tests replace. The real one below speaks HTTP/2; nothing else
// can, because APNs answers every HTTP/1.1 request with an HTTP/2 SETTINGS
// frame and undici cannot parse it.
export interface ApnsTransport {
  send(path: string, headers: Record<string, string>, body: string): Promise<ApnsTransportResponse>;
  close(): void;
}

// Each sender owns its connections. A timed-out check must never close an alarm connection.
export class ApnsTransports {
  private readonly transports = new Map<ApnsEnvironment, ApnsTransport>();

  constructor(private readonly options: { transport?: (authority: string) => ApnsTransport }) {}

  get(environment: ApnsEnvironment): ApnsTransport {
    const existing = this.transports.get(environment);
    if (existing !== undefined) return existing;
    const authority = apnsEndpoint(environment);
    const created = this.options.transport === undefined ? new Http2ApnsTransport(authority) : this.options.transport(authority);
    this.transports.set(environment, created);
    return created;
  }

  close(): void {
    for (const transport of this.transports.values()) transport.close();
  }
}

// Apple asks providers to keep one connection open rather than dial per
// notification, and this process is long lived, so the session is held and
// reused.
//
// A session Apple or a NAT dropped quietly is not `closed` and not
// `destroyed`, so it still looks usable and every send after it writes into a
// dead socket. Two things stop that. A PING every keepaliveMs asks whether the
// connection is really there and tears it down when it is not. And any failed
// send drops the session, so the next send dials a fresh one instead of
// repeating the same failure forever.
class Http2ApnsTransport implements ApnsTransport {
  private session: ClientHttp2Session | null = null;
  private keepalive: NodeJS.Timeout | null = null;

  constructor(
    private readonly authority: string,
    private readonly timeoutMs: number = 5_000,
    private readonly keepaliveMs: number = 30_000,
  ) {}

  async send(path: string, headers: Record<string, string>, body: string): Promise<ApnsTransportResponse> {
    const session = this.sessionFor();
    return new Promise<ApnsTransportResponse>((resolve, reject) => {
      const stream = session.request({ ":method": "POST", ":path": path, ...headers });
      const chunks: Buffer[] = [];
      let status = 0;
      let responseHeaders: Record<string, string> = {};
      let settled = false;

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        session.off("error", onSessionError);
        this.drop(session);
        stream.destroy();
        reject(transportError(error));
      };
      const onSessionError = (error: Error) => fail(error);
      session.once("error", onSessionError);

      stream.setTimeout(this.timeoutMs, () => fail(new Error(`no answer from ${this.authority} in ${this.timeoutMs}ms`)));
      stream.on("response", (received) => {
        status = Number(received[constants.HTTP2_HEADER_STATUS] ?? 0);
        responseHeaders = Object.fromEntries(Object.entries(received).map(([name, value]) => [name, String(value)]));
      });
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", (error: Error) => fail(error));
      stream.on("close", () => {
        if (settled) return;
        settled = true;
        session.off("error", onSessionError);
        // status stays 0 when the stream closed before Apple answered. A zero
        // status would look like a real reply to the dispatcher, so this has
        // to reject. Without it the send would never settle at all.
        if (status === 0) {
          this.drop(session);
          reject(transportError(new Error(`${this.authority} closed the stream with no answer`)));
          return;
        }
        resolve({ status, headers: responseHeaders, body: Buffer.concat(chunks).toString("utf8") });
      });
      stream.end(body);
    });
  }

  close(): void {
    const session = this.session;
    this.stopKeepalive();
    this.session = null;
    if (session !== null && !session.destroyed) session.close();
  }

  private sessionFor(): ClientHttp2Session {
    const current = this.session;
    if (current !== null && !current.closed && !current.destroyed) return current;
    const session = connect(this.authority);
    // A session with no error listener throws on the next tick and takes the
    // process with it, so the listener is attached before anything is sent.
    session.on("error", () => this.drop(session));
    session.on("close", () => this.drop(session));
    session.on("goaway", () => this.drop(session));
    this.session = session;
    this.startKeepalive(session);
    return session;
  }

  // Forgets a session so the next send dials a new one. It only forgets the
  // session passed in, so a send that failed on an old session cannot throw
  // away the fresh session a later send already opened.
  private drop(session: ClientHttp2Session): void {
    if (this.session !== session) return;
    this.session = null;
    this.stopKeepalive();
    if (!session.destroyed) session.destroy();
  }

  // Apple never says a connection died; the socket just stops answering. A
  // PING asks. If the last PING is still unanswered when the next one is due,
  // the connection is gone, and the session goes before a real push has to
  // find out the slow way.
  private startKeepalive(session: ClientHttp2Session): void {
    let waiting = false;
    const timer = setInterval(() => {
      if (this.session !== session || session.destroyed) return;
      if (waiting) {
        this.drop(session);
        return;
      }
      waiting = true;
      try {
        session.ping((error: Error | null) => {
          waiting = false;
          if (error !== null) this.drop(session);
        });
      } catch {
        waiting = false;
        this.drop(session);
      }
    }, this.keepaliveMs);
    // The timer must not be the reason the process stays alive.
    timer.unref();
    this.keepalive = timer;
  }

  private stopKeepalive(): void {
    if (this.keepalive === null) return;
    clearInterval(this.keepalive);
    this.keepalive = null;
  }
}

function apnsEndpoint(environment: ApnsEnvironment): string {
  return environment === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
}

function transportError(error: unknown): Error {
  return new Error(`apns transport failed: ${error instanceof Error ? error.message : String(error)}`);
}
