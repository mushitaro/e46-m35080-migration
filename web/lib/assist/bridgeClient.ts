/**
 * The tab's end of the assistant relay: one socket, kept open while ASSISTANT is on, answering the
 * calls that arrive on it.
 *
 * Ported from E46M3 /// MONITORING (src/lib/bridge/bridgeClient.ts there) and kept in its shape, so
 * the tabs of the family behave alike. What differs here:
 *
 *   - It makes no request of its own. The ticket comes from `ticket()`, which the hook gives it and
 *     which goes through `ownerApi` - the one way this app talks to its API, behind the first-run
 *     notice and the gate's `active` (lib/sync/ownerApi.ts). No ticket, no socket: someone who is
 *     not signed in never opens one, and nothing of theirs is sent.
 *   - The socket it opens is the one the ticket's answer names, on this origin, and nothing else.
 *   - Every call is answered by `answer(tool, args)`: the hook passes `callTool` (tools.ts), where
 *     the rules are. This file knows no tool.
 *   - There is no head unit here: this app is used at a bench, so no device claims the assistant
 *     over another.
 *
 *   1. `ticket()` - POST /api/bridge/ticket, sixty seconds' admission for the signed-in owner
 *   2. open the socket the answer names, offering `works-bridge.v1` and the ticket as subprotocols
 *   3. say hello (hello.ts: the tools, the guide, the capabilities), then answer each `call`
 *
 * It must never become the reason something else fails: nothing here throws into the page, and an
 * answer that throws becomes `ok: false` with its message. A dropped socket reconnects on its own
 * (1, 2, 5, 10, then every 30 s) with a fresh ticket each time.
 *
 * One assistant reaches one tab of this app, and a live tab keeps it. Opened on a second device,
 * this tab is refused (4002) and waits, 'held'; it asks again once a minute and gets the relay when
 * the holder has gone quiet, or at once when the owner presses SWITCH HERE (`takeover`). A socket
 * that misses two pongs running is taken for dead and replaced.
 */

export type BridgeState =
  /** ASSISTANT is off. */
  | 'off'
  /** Getting a ticket or opening the socket. */
  | 'connecting'
  /** Connected: the assistant can reach this tab. */
  | 'live'
  /** Not connected, will try again on its own. */
  | 'retrying'
  /** Another device's tab has the assistant. Asks again each minute, or at once with takeover(). */
  | 'held'
  /** The browser says there is no network. Tries again the moment it comes back. */
  | 'offline'
  /** Not connected, and will not try again until ASSISTANT is switched off and on. */
  | 'stopped';

/** Why it is not live, as a code the screen has words for (lib/copy/assist.ts). */
export type BridgeWhy =
  | 'signed-out'
  | 'notice'
  | 'no-relay'
  | 'gate-unknown'
  | 'ticket-refused'
  | 'no-network'
  | 'socket'
  | 'closed'
  | 'no-pong'
  | 'held'
  | 'held-same-device'
  | null;

export interface BridgeStatus {
  state: BridgeState;
  why: BridgeWhy;
  /** Seconds until the next try, when it is retrying. */
  retryIn: number | null;
  /** Calls answered since it was switched on. */
  calls: number;
  /** The last call answered: which tool, and whether the tab did it or refused. */
  last: { tool: string; ok: boolean; at: number } | null;
  /** 'held': the name of the device that has the assistant, when the relay says. */
  holder: string | null;
  /** What the relay said to the last hello: kept the tools and guide, or refused them and why. */
  catalog: { accepted: true; hash: string } | { accepted: false; reason: string } | null;
}

/** What `ticket()` answers: the ticket and the socket to open, or why there is none. */
export type TicketAnswer =
  | { ok: true; ticket: string; url: string }
  | { ok: false; why: 'signed-out' | 'notice' | 'no-relay' | 'gate-unknown' | 'ticket-refused' | 'no-network' };

export interface BridgeClientOptions {
  ticket: () => Promise<TicketAnswer>;
  /** One call, answered. Whatever it returns is the tab's answer; a throw becomes `ok: false`. */
  answer: (tool: string, args: unknown) => Promise<unknown>;
  /** The hello, without its `type`/`proto`/`app` (hello.ts `helloOf`), read for each socket. */
  hello: () => object;
  onStatus: (s: BridgeStatus) => void;
  /** This device: a random id it keeps. Read for each socket. */
  deviceId?: () => string | null;
  /** Where a relative socket path is resolved; the page's location otherwise. */
  base?: string;
  /** Injectable for the tests; the browser's own otherwise. */
  WebSocket?: typeof WebSocket;
  net?: Net;
  now?: () => number;
}

export interface Net {
  online(): boolean;
  /** Calls back on every change; returns the unsubscribe. */
  subscribe(onChange: (online: boolean) => void): () => void;
}

/** The window's network state, or always-online where there is no window (tests, the prerender). */
const browserNet: Net = {
  online: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  subscribe: (onChange) => {
    if (typeof window === 'undefined') return () => {};
    const on = () => onChange(true);
    const off = () => onChange(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  },
};

export const BRIDGE_PROTOCOL = 'works-bridge.v1';
const BACKOFF_S = [1, 2, 5, 10, 30];
const SLOW_RETRY_S = 60;
const HELD_RETRY_S = 60;
/** The relay's refusal: another device's live tab has the assistant. */
export const HELD_CLOSE_CODE = 4002;
/** The relay's replacement: a newer socket from this same device (another tab of it) took over. */
export const REPLACED_CLOSE_CODE = 4003;
/** Another device took the assistant from this tab. */
export const TAKEN_CLOSE_CODE = 4000;
const PING_MS = 25_000;
/** Pongs missed in a row before the socket is taken for dead and replaced. */
export const MISSED_PONGS = 2;
/** An answer that has not come by now is reported as failed; the relay itself waits 20 s. */
export const ANSWER_TIMEOUT_MS = 15_000;
/** Largest answer sent; the relay refuses anything over 2 MB. */
const MAX_ANSWER_CHARS = 1_500_000;

const OFF: BridgeStatus = { state: 'off', why: null, retryIn: null, calls: 0, last: null, holder: null, catalog: null };

export class BridgeClient {
  private ws: WebSocket | null = null;
  private running = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  /** Pings sent on the open socket since its last pong. */
  private unanswered = 0;
  private unsubscribeNet: (() => void) | null = null;
  private status: BridgeStatus = OFF;
  /** The next socket asks the relay to take the assistant from a live tab - the owner's press. */
  private takeoverNext = false;
  private readonly o: BridgeClientOptions;

  constructor(options: BridgeClientOptions) {
    this.o = options;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    this.status = { ...OFF, state: 'connecting' };
    this.emit();
    this.unsubscribeNet = this.net().subscribe((online) => (online ? this.backOnline() : this.wentOffline()));
    void this.connect();
  }

  stop(): void {
    this.running = false;
    this.unsubscribeNet?.();
    this.unsubscribeNet = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.clearPing();
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close(1000, 'ASSISTANT switched off');
    } catch {
      /* already closed */
    }
    this.set('off', null);
  }

  /** SWITCH HERE: take the assistant from whichever device has it now. */
  takeover(): void {
    if (!this.running) this.running = true;
    this.takeoverNext = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.drop('switching', 1000);
    void this.connect();
  }

  private net(): Net {
    return this.o.net ?? browserNet;
  }

  /** Drop the socket in hand, whatever state it is in, without its close deciding anything. */
  private drop(reason: string, code = 4100) {
    const ws = this.ws;
    this.ws = null;
    this.clearPing();
    try {
      ws?.close(code, reason);
    } catch {
      /* already closed */
    }
  }

  /** The network is back: whatever this tab was waiting for, connect now with a fresh socket. */
  private backOnline() {
    if (!this.running || this.status.state === 'held') return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.drop('network back');
    this.attempt = 0;
    void this.connect();
  }

  /** No network: say so, and wait for it rather than count retries against nothing. */
  private wentOffline() {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.drop('offline');
    this.set('offline', 'no-network');
  }

  /** Held by another device: wait, and ask again in a minute - or, `again: false`, only when asked. */
  private hold(why: 'held' | 'held-same-device', holder: string | null, again = true) {
    if (!this.running) return;
    this.status = { ...this.status, state: 'held', why, holder, retryIn: null };
    this.emit();
    if (!again) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.connect();
    }, HELD_RETRY_S * 1000);
  }

  private emit() {
    try {
      this.o.onStatus({ ...this.status });
    } catch {
      /* a listener's problem is not the relay's */
    }
  }

  private set(state: BridgeState, why: BridgeWhy, retryIn: number | null = null) {
    this.status = { ...this.status, state, why, retryIn, holder: state === 'held' ? this.status.holder : null };
    this.emit();
  }

  private clearPing() {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
  }

  private retry(why: BridgeWhy, slow = false) {
    if (!this.running) return;
    const s = slow ? SLOW_RETRY_S : BACKOFF_S[Math.min(this.attempt, BACKOFF_S.length - 1)];
    this.attempt++;
    this.set('retrying', why, s);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.connect();
    }, s * 1000);
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    if (!this.net().online()) {
      this.wentOffline();
      return;
    }
    this.set('connecting', null);
    let answer: TicketAnswer;
    try {
      answer = await this.o.ticket();
    } catch {
      answer = { ok: false, why: 'no-network' };
    }
    if (!this.running) return;
    if (!answer.ok) {
      if (answer.why === 'no-relay') {
        // This deployment has no relay configured: asking again would only ask again.
        this.running = false;
        this.set('stopped', 'no-relay');
        return;
      }
      if (answer.why === 'no-network' && !this.net().online()) this.wentOffline();
      else this.retry(answer.why, answer.why === 'signed-out' || answer.why === 'notice');
      return;
    }

    let url: string;
    try {
      url = toSocketUrl(answer.url, this.o.base);
      if (this.takeoverNext) url = withParam(url, 'takeover', '1');
      this.takeoverNext = false;
      const did = this.o.deviceId?.() ?? null;
      if (did) url = withParam(url, 'did', did);
    } catch {
      this.retry('socket');
      return;
    }

    const WS = this.o.WebSocket ?? WebSocket;
    let ws: WebSocket;
    try {
      ws = new WS(url, [BRIDGE_PROTOCOL, `t.${answer.ticket}`]);
    } catch {
      this.retry('socket');
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.set('live', null);
      try {
        ws.send(JSON.stringify(this.o.hello()));
      } catch {
        /* the close handler decides */
      }
      this.clearPing();
      this.unanswered = 0;
      this.ping = setInterval(() => {
        if (this.ws !== ws) return;
        // A socket the network dropped under it never says so; its silence does.
        if (this.unanswered >= MISSED_PONGS) {
          this.drop('no pong');
          this.retry('no-pong');
          return;
        }
        this.unanswered++;
        try {
          ws.send('ping');
        } catch {
          /* close handler */
        }
      }, PING_MS);
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      if (ev.data === 'pong') {
        this.unanswered = 0;
        return;
      }
      let msg: { type?: unknown; id?: unknown; tool?: unknown; args?: unknown; hash?: unknown; reason?: unknown };
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'hello_accepted' || msg.type === 'hello_refused') {
        this.status = {
          ...this.status,
          catalog:
            msg.type === 'hello_accepted'
              ? { accepted: true, hash: typeof msg.hash === 'string' ? msg.hash : '' }
              : { accepted: false, reason: typeof msg.reason === 'string' ? msg.reason : 'refused' },
        };
        this.emit();
        return;
      }
      if (msg.type !== 'call' || typeof msg.id !== 'string' || typeof msg.tool !== 'string') return;
      void this.answer(ws, msg.id, msg.tool, msg.args);
    };
    ws.onclose = (ev: CloseEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearPing();
      if (!this.running) return;
      if (ev.code === HELD_CLOSE_CODE) {
        this.hold('held', typeof ev.reason === 'string' && ev.reason.startsWith('held:') ? ev.reason.slice(5) : null);
        return;
      }
      if (ev.code === TAKEN_CLOSE_CODE) {
        this.hold('held', null);
        return;
      }
      // Another tab of this same device opened a newer socket. Asking again would take it back
      // from that tab a minute later, and the two would trade it; this one waits for SWITCH HERE.
      if (ev.code === REPLACED_CLOSE_CODE) {
        this.hold('held-same-device', null, false);
        return;
      }
      this.retry('closed');
    };
    ws.onerror = () => {
      /* onclose follows and decides */
    };
  }

  private async answer(ws: WebSocket, id: string, tool: string, args: unknown): Promise<void> {
    let reply: { type: 'result'; id: string; ok: boolean; result?: unknown; error?: string };
    let did = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const result = await Promise.race([
        this.o.answer(tool, args),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('The tab took too long to answer.')), ANSWER_TIMEOUT_MS);
        }),
      ]);
      // A refusal by the tab's own rules is an answer, not a failure of the call: the assistant
      // reads `refused` and `why` and says so.
      did = !(result && typeof result === 'object' && (result as { ok?: unknown }).ok === false);
      reply = { type: 'result', id, ok: true, result };
    } catch (e) {
      reply = { type: 'result', id, ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      if (timer) clearTimeout(timer);
    }
    let text = JSON.stringify(reply);
    if (text.length > MAX_ANSWER_CHARS) {
      did = false;
      text = JSON.stringify({ type: 'result', id, ok: false, error: 'The answer was too large to send; ask for less.' });
    }
    try {
      ws.send(text);
    } catch {
      /* the socket went; the relay times the call out */
    }
    this.status = { ...this.status, calls: this.status.calls + 1, last: { tool, ok: did, at: (this.o.now ?? Date.now)() } };
    this.emit();
  }
}

/** `url` with one query parameter set. */
function withParam(url: string, key: string, value: string): string {
  const u = new URL(url);
  u.searchParams.set(key, value);
  return u.toString();
}

/**
 * The socket the ticket's answer names, as a WebSocket URL - on this origin only. An answer that
 * names another host is not followed: the tab talks to its own origin and to nobody else.
 */
export function toSocketUrl(url: string, base?: string): string {
  const here = new URL(base ?? (typeof location !== 'undefined' ? location.href : 'http://localhost/'));
  const u = new URL(url, here);
  if (u.origin !== here.origin) throw new Error('The socket is not on this origin.');
  if (u.protocol === 'https:') u.protocol = 'wss:';
  else if (u.protocol === 'http:') u.protocol = 'ws:';
  return u.toString();
}
