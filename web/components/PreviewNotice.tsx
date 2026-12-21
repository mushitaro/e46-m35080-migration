'use client';

/**
 * The gate in front of the ACW build: the disclaimer, and what the build sends - in front of
 * everyone, signed in or not, because the app is open to everyone.
 *
 * The family's one shape (TUNER's disclaimer, tsunagi-m-ux section 6): the five lines, the note that
 * pressing the button accepts them, and the notice UNDER that note, so that "the above" stays the
 * five lines. The words are lib/copy/sync.ts, and the privacy policy says the notice's at length
 * under #preview.
 *
 * A gate, not a dialog: no X, no backdrop click, no Escape. The one way past it is AGREE & CONTINUE,
 * and behind it the header and the work area are `inert` (page.tsx), so neither a click nor Tab
 * reaches a control. It is not what holds the data back, though: every request path waits for the
 * same answer, and then for the gate's (lib/sync/ownerApi.ts).
 *
 * The list-shaped modal of tsunagi-m-design section 5.4 - 440 x 712, vertical phi - because it is a
 * column of items read top to bottom. Focus goes to the card, not the button: it is there to be
 * read, and Enter on arrival should not accept it unread.
 *
 * Production and staging draw nothing, and do not even read the storage (usePreviewNoticeOpen).
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle } from 'lucide-react';
import { LABEL, Pane, Section } from '@/components/ui';
import { useVariant } from '@/lib/domain/variant';
import { NOTICE_TITLE, privacyUrl, syncCopy } from '@/lib/copy/sync';
import { acknowledgeNotice, noticeAcknowledged, noticeRequired, subscribeNotice } from '@/lib/sync/previewNotice';

const yes = () => true;
const listenToNothing = () => () => {};

/**
 * Whether the dialog covers the app now.
 *
 * False in the prerender, and wherever this build is not the preview - where the storage is not
 * even read. In the ACW build it is open until it is answered here or, for good, in another tab.
 */
export function usePreviewNoticeOpen(): boolean {
  const variant = useVariant();
  const asks = variant === 'preview';
  const acknowledged = useSyncExternalStore(asks ? subscribeNotice : listenToNothing, asks ? noticeAcknowledged : yes, yes);
  return noticeRequired(variant, acknowledged);
}

/** What is said, and the prose around it. The "when" lines step back one shade. */
const WHAT = 'text-[11px] leading-relaxed text-slate-300';
const AROUND = 'text-[11px] leading-relaxed text-slate-400';

export function PreviewNotice({ open }: { open: boolean }) {
  const card = useRef<HTMLDivElement>(null);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  useEffect(() => {
    if (open) card.current?.focus();
  }, [open]);

  if (!open) return null;
  const { disclaimer: d, notice: c } = syncCopy();

  return (
    <>
      {/* Scrim, with no handler: clicking beside the dialog does nothing. Blurred only on a wide
          layout, as ConfirmDialog's is. */}
      <div className="fixed inset-0 z-[100] bg-slate-950/70 min-[900px]:backdrop-blur-sm" />
      {/* A floating surface, so the one outline it is allowed (check_ui_tokens.mjs). max-h only
          clamps it on a short viewport; the body scrolls then, and the footer stays. */}
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="disclaimer-title"
        aria-describedby="disclaimer-intro"
        tabIndex={-1}
        className="fixed left-1/2 top-1/2 z-[110] flex h-[712px] max-h-[80vh] w-[440px] max-w-[calc(100vw-24px)]
                   -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-slate-700 bg-slate-900 p-4
                   shadow-xl outline-none"
      >
        <div className="flex h-6 shrink-0 items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
          <h2 id="disclaimer-title" className={`${LABEL} text-slate-300`}>
            {d.title}
          </h2>
        </div>

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          <Pane>
            <p id="disclaimer-intro" className={WHAT}>
              {d.intro}
            </p>
            <ul className="flex flex-col gap-2">
              {d.lines.map((line, i) => (
                <li key={i} className={`flex gap-2 ${WHAT}`}>
                  <span aria-hidden="true" className="shrink-0 text-slate-600">
                    —
                  </span>
                  <span>
                    {line.map((part, j) =>
                      typeof part === 'string' ? (
                        part
                      ) : (
                        <span key={j} className="font-bold text-slate-100">
                          {part.b}
                        </span>
                      ),
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[11px] leading-relaxed text-slate-500">{d.agreeNote}</p>

            <div className="border-t border-slate-800 pt-3">
              <Section title={NOTICE_TITLE}>
                <p className={WHAT}>{c.open}</p>
                <p className={WHAT}>{c.limits}</p>
                <p className={WHAT}>{c.ai}</p>
                <p className={WHAT}>{c.lead}</p>
              </Section>
            </div>
            <Section title={c.sessionsTitle}>
              <p className={WHAT}>{c.sessions}</p>
              <p className={AROUND}>{c.sessionsWhen}</p>
            </Section>
            <Section title={c.recordsTitle}>
              <p className={WHAT}>{c.records}</p>
              <p className={AROUND}>{c.recordsWhen}</p>
            </Section>
            <p className={AROUND}>{c.alsoSent}</p>
            <Section title={c.assistantTitle}>
              <p className={WHAT}>{c.assistant}</p>
              <p className={AROUND}>{c.assistantWhen}</p>
            </Section>
            <Section title={c.purposeTitle}>
              <p className={WHAT}>{c.purpose}</p>
            </Section>
            <Section title={c.whereTitle}>
              <p className={WHAT}>{c.where}</p>
            </Section>
            <Section title={c.deleteTitle}>
              <p className={WHAT}>{c.deleteBody}</p>
            </Section>
            {/* The policy, in a new tab: a same-tab navigation would drop the page this is the
                door to. */}
            <p>
              <a
                href={privacyUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-blue-400 underline underline-offset-2 transition-colors hover:text-blue-300"
              >
                {c.policy}
              </a>
            </p>
          </Pane>
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-between gap-4 border-t border-slate-800 pt-3">
          <label className={`inline-flex cursor-pointer select-none items-center gap-1.5 ${LABEL} text-slate-400`}>
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="h-3 w-3 accent-blue-500"
            />
            {d.dontShow}
          </label>
          <button
            type="button"
            onClick={() => acknowledgeNotice(dontShowAgain)}
            className={`shrink-0 rounded bg-blue-600 px-3 py-1 ${LABEL} text-white transition-colors hover:bg-blue-500`}
          >
            {d.agree}
          </button>
        </div>
      </div>
    </>
  );
}
