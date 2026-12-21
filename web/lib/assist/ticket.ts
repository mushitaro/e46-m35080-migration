/**
 * Asking this origin for a ticket to the assistant relay - through `ownerApi`, like everything this
 * app sends (lib/sync/ownerApi.ts): not before the first-run notice is answered, and not unless the
 * gate says an owner is signed in. Someone who is not signed in makes no request here at all.
 *
 * The answer names the socket to open (functions/api/bridge/ticket.ts `SOCKET_PATH`); the tab
 * opens that and nothing else (bridgeClient.ts `toSocketUrl`).
 */

import { ownerApi } from '@/lib/sync/ownerApi';
import type { TicketAnswer } from './bridgeClient';

type TicketBody = { ticket?: string; url?: string; error?: string };

export async function askTicket(): Promise<TicketAnswer> {
  const r = await ownerApi<TicketBody>('/api/bridge/ticket', { method: 'POST', body: {} });
  if (r.refused === 'notice') return { ok: false, why: 'notice' };
  if (r.refused === 'unknown') return { ok: false, why: 'gate-unknown' };
  if (r.refused === 'signed-out' || r.expired) return { ok: false, why: 'signed-out' };
  if (r.status === 0) return { ok: false, why: 'no-network' };
  if (r.status === 503 && r.data?.error === 'bridge_unavailable') return { ok: false, why: 'no-relay' };
  if (!r.ok || !r.data?.ticket || !r.data.url) return { ok: false, why: 'ticket-refused' };
  return { ok: true, ticket: r.data.ticket, url: r.data.url };
}
