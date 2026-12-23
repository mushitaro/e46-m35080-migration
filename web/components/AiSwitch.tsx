'use client';

/**
 * ACW - the one switch for the owner's assistant, in the header, the same in every M tool
 * (tsunagi-m-chrome section 2, operator 2026-12-22). It was an `AI` beside the badge while the
 * badge said WORKS; ACW is AGENTS Co-WORKS, so the two said one thing twice. There is no other;
 * RECORDS > SYNC shows the state and says where the switch is (AssistantSection below).
 *
 * A switch, not a link: `role="switch"` and `aria-checked`. Off, a press shows what turning it on
 * sends, and turns it on only when that is agreed; on, a press turns it off. Its look is its state,
 * in tint alone: blue when the assistant can reach this tab, a pulse while
 * connecting, amber when another device has it, slate when off. No outline in any state. Every
 * state keeps the same word and box, so the header does not move. `after` widens what a finger can hit.
 *
 * Outside the ACW build it is the plain badge (VariantBadge). Disabled, but not faded, until the first-run notice is answered and
 * an owner is signed in, with the reason in its title - the AI features are for a signed-in owner
 * (lib/hooks/useAssistant.ts).
 *
 * The notice is the family's: the shared dialog shape, the assistant's glyph, titled for what the
 * press will do, CANCEL plain and the answer tinted, no X, Escape cancels. One item per question
 * rather than one paragraph (tsunagi-m-ux section 17). It is put on the body, not beside the switch:
 * the header carries a backdrop blur, which is a containing block for anything fixed inside it.
 */

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot } from 'lucide-react';
import { LABEL, Section, TextButton } from '@/components/ui';
import { VariantBadge } from '@/components/VariantBadge';
import { useBuildLabel } from '@/lib/domain/variant';
import { ASSIST_WORDS, assistCopy } from '@/lib/copy/assist';
import { CHROME } from '@/lib/copy/chrome';
import type { BridgeState } from '@/lib/assist/bridgeClient';
import type { UseAssistant } from '@/lib/hooks/useAssistant';

const OFF = 'bg-slate-500/10 text-slate-500';
const TRYING = 'bg-slate-500/10 text-slate-400 animate-pulse';
const LOOK: Record<BridgeState, string> = {
  live: 'bg-blue-500/15 text-blue-300',
  connecting: TRYING,
  retrying: TRYING,
  offline: TRYING,
  held: 'bg-amber-500/15 text-amber-300',
  off: OFF,
  stopped: OFF,
};

/** The state in a sentence: for the switch's title and for RECORDS > SYNC. */
export function assistantSentence(a: UseAssistant): string {
  const c = assistCopy();
  if (!a.allowed) return a.needs === 'sign-in' ? c.needsSignIn : a.needs === 'unknown' ? c.needsUnknown : c.needsNotice;
  const s = a.status;
  const parts = [c.state[a.on ? s.state : 'off']];
  if (a.on && s.why) parts.push(c.why[s.why]);
  if (a.on && s.retryIn !== null) parts.push(c.retryIn(s.retryIn));
  if (a.on && s.state === 'held' && s.holder) parts.push(c.heldBy(s.holder));
  return parts.join(' ');
}

export function AiSwitch({ assistant: a }: { assistant: UseAssistant }) {
  const [asking, setAsking] = useState(false);
  const c = assistCopy();

  useEffect(() => {
    if (!asking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAsking(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asking]);

  const label = useBuildLabel();
  if (!a.preview || !label) return <VariantBadge />;
  const state: BridgeState = a.on ? a.status.state : 'off';
  const title = `${ASSIST_WORDS.name}: ${assistantSentence(a)}${a.allowed ? ` ${a.on ? c.pressOff : c.pressOn}` : ''}`;

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={a.on}
        aria-label={`${label} ${ASSIST_WORDS.name}`}
        title={title}
        disabled={!a.allowed}
        onClick={() => (a.on ? a.setOn(false) : setAsking(true))}
        className={`relative after:absolute after:-inset-2 after:content-[''] shrink-0 rounded px-1.5 py-0.5 transition-colors disabled:cursor-not-allowed ${LABEL} ${LOOK[state]}`}
      >
        {label}
      </button>
      {asking &&
        createPortal(
          <>
            {/* The scrim does not dismiss: a stray press must not answer for the owner. */}
            <div className="fixed inset-0 z-[100] bg-slate-950/70 min-[900px]:backdrop-blur-sm" />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="assistant-title"
              className="fixed left-1/2 top-1/2 z-[110] flex max-h-[min(84dvh,560px)] w-[min(560px,calc(100vw-2rem))]
                         -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-slate-700 bg-slate-900 p-4
                         shadow-xl animate-in fade-in zoom-in-95 duration-200"
            >
              <div className="flex shrink-0 items-center gap-2 border-b border-slate-800 pb-2">
                <Bot className="size-3.5 shrink-0 text-blue-400" />
                <h2 id="assistant-title" className={`${LABEL} text-slate-300`}>
                  {c.consent.title}
                </h2>
              </div>
              <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 text-[11px] leading-relaxed text-slate-300">
                <p>{c.consent.lead}</p>
                <dl className="flex flex-col gap-2">
                  {c.consent.items.map((item) => (
                    <div key={item.title}>
                      <dt className="font-bold text-slate-100">{item.title}</dt>
                      <dd>{item.body}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-slate-500">{c.consent.off}</p>
              </div>
              <div className="mt-3 flex shrink-0 justify-end gap-2 border-t border-slate-800 pt-3">
                <button type="button" onClick={() => setAsking(false)} className={`rounded px-4 py-3 ${LABEL} text-slate-400 transition-colors hover:text-slate-200`}>
                  {CHROME.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAsking(false);
                    a.setOn(true);
                  }}
                  className={`rounded bg-blue-500/15 px-4 py-3 ${LABEL} text-blue-300 transition-colors hover:bg-blue-500/25`}
                >
                  {c.consent.turnOn}
                </button>
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

/**
 * RECORDS > SYNC's part of it: the state in words, and SWITCH HERE when another device has the
 * assistant. Not a second switch - it says where the switch is. Only for a signed-in owner, where
 * the account's other AI features are.
 */
export function AssistantSection({ assistant: a }: { assistant: UseAssistant }) {
  if (!a.preview || !a.allowed) return null;
  const c = assistCopy();
  const catalog = a.on ? a.status.catalog : null;
  return (
    <div className="px-5 pb-4">
      <Section
        title={ASSIST_WORDS.name}
        actions={
          a.on && a.status.state === 'held' ? <TextButton onClick={a.takeover}>{ASSIST_WORDS.switchHere}</TextButton> : undefined
        }
      >
        <p className={`text-[11px] leading-relaxed ${a.on && a.status.state === 'live' ? 'text-slate-300' : 'text-slate-400'}`} role="status">
          {assistantSentence(a)}
          {a.on && a.status.calls > 0 ? ` ${c.calls(a.status.calls)}` : ''}
        </p>
        {catalog && !catalog.accepted && <p className="text-[11px] leading-relaxed text-amber-400">{c.refusedCatalog(catalog.reason)}</p>}
        <p className="text-[11px] leading-relaxed text-slate-500">{c.where}</p>
      </Section>
    </div>
  );
}
