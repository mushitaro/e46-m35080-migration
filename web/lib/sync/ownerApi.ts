/**
 * The one way this app talks to its own API: `api()` (owner-sync.ts), asked of the gate first.
 *
 * WHY IT EXISTS. The ACW build is open to everyone (GATE_MODE=open). Someone who has not signed in
 * can use it, and the privacy policy says that then nothing is sent. The API would answer 401 - but
 * by then the request, and whatever it carries, has left the device. So the question is asked before
 * anything goes: the gate's own status says whether this browser is signed in with the right, and
 * only `active` lets a request out. Asking it carries nothing of the owner's, and the policy names
 * it ("checking whether you are signed in").
 *
 * NOT THE SAME AS "LAPSED". The gate answers `expired` both for a lapsed sign-in and for someone who
 * never signed in. `signedInBefore()` tells the two apart on this device, which is what the words on
 * screen and the outbox need: a lapsed owner's records wait for them, a stranger's are not kept for
 * anyone.
 *
 * `unknown` - offline, m3 not answering - is neither: nothing is sent, and nobody is told they are
 * signed out.
 *
 * Every module that sends imports `ownerApi` and never `api`; test/previewNotice.test.ts reads the
 * source and says so. The reference data (lib/refdata/load.ts) is read as text, so it makes its own
 * request - behind `sendGate()`, as here. The same file as E46M3SMG2 /// MAPPING's (the family's
 * shape), with this app's `syncAllowed()`.
 */
import { api, gateStatus, type ApiResult, type GateState } from './owner-sync';
import { syncAllowed } from './previewNotice';

/** May something of the owner's leave this device now? `notice`: the first-run dialog comes first. */
export async function sendGate(): Promise<GateState | 'notice'> {
  if (!syncAllowed()) return 'notice';
  return (await gateStatus()).state;
}

export interface OwnerResult<T> extends ApiResult<T> {
  /** No request was made, and why. */
  refused?: 'notice' | 'signed-out' | 'unknown';
}

/** `api()`, when the gate says who is asking - and no request at all when it does not. Never throws. */
export async function ownerApi<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<OwnerResult<T>> {
  const state = await sendGate();
  if (state === 'active') return api<T>(path, init);
  const none = { ok: false, status: 0, data: null, expired: false, tooLarge: false };
  if (state === 'expired') return { ...none, expired: true, refused: 'signed-out' };
  return { ...none, refused: state };
}

/**
 * Whether an account was ever confirmed on this device. The key is the canonical outbox's
 * (owner-sync.ts `ACCOUNT_KEY`): the account it stamps a waiting record with.
 */
export function signedInBefore(): boolean {
  try {
    return localStorage.getItem('owner-sync:account') !== null;
  } catch {
    return false;
  }
}
