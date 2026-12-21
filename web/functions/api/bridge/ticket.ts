import { json, ownerOf, unauthorized } from '../../_owner-gate/owner';

/**
 * POST /api/bridge/ticket - sixty seconds' admission to the assistant relay, for the owner the gate
 * just confirmed.
 *
 * Ported from E46M3 /// MONITORING (functions/api/bridge/ticket.ts there), which ported TUNER's. The
 * relay (TSUNAGI///Matrix, matrix-tsunagi/bridge) is handed the ticket in the WebSocket subprotocol
 * list - never in the URL - and asks the M platform whether it holds:
 *
 *     v1.<base64url(JSON {o: owner id, a: 'migration', s: Mainstay, e: expiry, n: nonce})>.<base64url(HMAC-SHA256)>
 *
 * `a` is the relay's name for this app - its TSUNAGI///M category, the head of every tool name
 * (lib/assist/hello.ts `HELLO_APP`). `s` is the Mainstay this deployment serves (`M_MAINSTAY` in
 * wrangler.jsonc, `m3`): the room is `migration@<s>:<account>`.
 *
 * BRIDGE_TICKET_SECRET is this app's own key at the platform (purpose relay-tab, target migration;
 * tsunagi-m-platform docs/runbook-s4.md section 12). A Pages secret, piped in, never printed, never
 * here. A key leaked from one app mints no other app's tickets.
 *
 * Only an owner gets one. The ACW build is open to everyone, but the assistant is an AI feature:
 * `ownerOf` is the same question every /api/ route here asks, and without an owner the answer is 401
 * and nothing else. The tab does not even ask until the gate says `active` (lib/sync/ownerApi.ts).
 *
 * POST rather than GET so the gate's own-origin rule for writes applies: another site cannot mint a
 * ticket with the owner's cookie by putting this address in an <img>.
 */

interface BridgeEnv {
  BRIDGE_TICKET_SECRET?: string;
  /** The relay's tab socket. A var in wrangler.jsonc; without it the bridge is off for everyone. */
  BRIDGE_TAB_URL?: string;
  /** The Mainstay's slug, the ticket's `s` (wrangler.jsonc: `m3`). */
  M_MAINSTAY?: string;
}

export const TICKET_APP = 'migration';
const TTL_S = 60;
/** This origin's pass-through (socket.ts). The tab opens what this answer names and nothing else. */
export const SOCKET_PATH = '/api/bridge/socket';

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** The platform's slug shape (tsunagi-m-platform's door.ts: `SLUG`). */
const SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;

export async function mintTicket(secret: string, owner: string, nowSec: number, mainstay?: string): Promise<string> {
  const n = b64url(crypto.getRandomValues(new Uint8Array(9)));
  const s = mainstay && SLUG.test(mainstay) ? { s: mainstay } : {};
  const payload = b64url(enc.encode(JSON.stringify({ o: owner, a: TICKET_APP, ...s, e: Math.floor(nowSec) + TTL_S, n })));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`v1.${payload}`)));
  return `v1.${payload}.${b64url(sig)}`;
}

export const onRequestPost = async ({ env, data }: { env: BridgeEnv; data: Record<string, unknown> }): Promise<Response> => {
  const owner = ownerOf(data);
  if (!owner) return unauthorized();
  const secret = env.BRIDGE_TICKET_SECRET;
  // Not configured is said as such, so the switch can tell "this build has no relay" from "down".
  if (!secret || secret.length < 32 || !env.BRIDGE_TAB_URL) return json({ error: 'bridge_unavailable' }, 503);
  return json({ ticket: await mintTicket(secret, owner.id, Date.now() / 1000, env.M_MAINSTAY), url: SOCKET_PATH, ttl: TTL_S });
};
