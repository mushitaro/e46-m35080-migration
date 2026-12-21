/**
 * The ACW build's first-run dialog - the disclaimer and, under it, the notice of what the build
 * sends - and the two answers it leaves behind.
 *
 * Until it is answered nothing is sent, and nothing is even asked of the gate. The dialog
 * (components/PreviewNotice.tsx) covers the app in front of everyone, signed in or not, because the
 * build is open to everyone (GATE_MODE=open); and every request path asks `syncAllowed()` first,
 * then the gate (lib/sync/ownerApi.ts). It never asks whether anyone is signed in: the disclaimer is
 * for whoever is holding the tool.
 *
 * m3 used to say the notice on its own /preview-notice page before it issued the session. The
 * operator moved it into the app (2026-09-24), as TUNER's first-run dialog is: the app is where the
 * sending happens, so the app says it.
 *
 * Framework-free, like owner-sync.ts. The React half is in the component.
 *
 * WHAT IS STORED
 *
 * `preview-notice:v3` in localStorage, holding when the notice was confirmed; its presence is the
 * answer. The version is in the KEY: when what the build sends, or says about it, changes enough to
 * be said again, the next notice is a new key, and everyone is asked once more. `v2` since the build
 * opened (2026-12-02); `v3` since ASSISTANT - what the owner's AI is sent when it asks (2026-12-21).
 *
 * `disclaimer:v1`, the disclaimer's answer, only when DON'T SHOW AGAIN was ticked. Unticked, it
 * holds for this page and the dialog comes back on the next load (operator, 2026-10-28, for every
 * tool of the family).
 *
 * Storage that cannot be read cannot say either was answered, so the dialog is shown. Storage that
 * cannot be written does not trap the reader behind it: the answer holds in memory for this page
 * load, and the dialog comes back on the next.
 *
 * Once this page has seen the answers it keeps them until the page is closed. A dialog that came
 * back mid-session because the storage was cleared somewhere else - over a write in progress, say -
 * would be worse than one that waits for the next load.
 */

import type { Variant } from '@/lib/domain/variant';
import { isPreviewBuild } from './owner-sync';

export const NOTICE_KEY = 'preview-notice:v3';
export const DISCLAIMER_KEY = 'disclaimer:v1';

let seen = false;
const listeners = new Set<() => void>();

/** Whether the dialog has been answered: here, or - both halves - kept on this browser. Never throws. */
export function noticeAcknowledged(): boolean {
  if (seen) return true;
  try {
    seen = localStorage.getItem(NOTICE_KEY) !== null && localStorage.getItem(DISCLAIMER_KEY) !== null;
  } catch {
    // No storage, or it refused: nothing here can say it was answered.
  }
  return seen;
}

/**
 * The one way past the dialog: AGREE AND CONTINUE. The notice's confirmation is kept whenever
 * storage allows, the disclaimer's only when DON'T SHOW AGAIN is ticked. Never throws.
 */
export function acknowledgeNotice(dontShowAgain: boolean, at: number = Date.now()): void {
  seen = true;
  try {
    const when = new Date(at).toISOString();
    localStorage.setItem(NOTICE_KEY, when);
    if (dontShowAgain) localStorage.setItem(DISCLAIMER_KEY, when);
  } catch {
    // Not kept: answered for this page load only, and asked again on the next.
  }
  for (const l of listeners) l();
}

/** For useSyncExternalStore. An answer kept in another tab of this browser counts here too. */
export function subscribeNotice(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === NOTICE_KEY || e.key === DISCLAIMER_KEY) fn();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Whether the dialog covers the app: in the ACW build, until it has been answered - signed in or
 * not. A release and staging send nothing and draw nothing, whatever the browser has stored.
 */
export function noticeRequired(variant: Variant, acknowledged: boolean): boolean {
  return variant === 'preview' && !acknowledged;
}

/**
 * Whether this page may ask the gate anything at all, let alone send: the ACW build, its dialog
 * answered. The gate's own answer comes after this one (lib/sync/ownerApi.ts).
 */
export const syncAllowed = (): boolean => isPreviewBuild() && noticeAcknowledged();
