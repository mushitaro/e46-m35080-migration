'use client';

/**
 * CASE: a fault tracked down from its symptom to a part of the board (lib/diagnosis).
 *
 * The work surface is the case: its plan (the playbook's steps, the next one open with the one thing
 * it asks for - CaseSteps.tsx), what the evidence points at so far, and the record. A person looks,
 * taps and measures; this screen reads, drives and writes down.
 *
 * A suggestion is not a finding. `assess` says what the entries point at and what was not checked;
 * a person presses KEEP for it to be recorded as one.
 */

import { useState } from 'react';
import { ArrowLeft, Check, Plus, SkipForward, Trash2 } from 'lucide-react';
import { Choice, DriveStatus, FIELD, PROSE, StepAction, lampKeys, subjectText } from '@/components/panels/CaseSteps';
import { MicroLabel, Pill, Section, TextButton, type Tone } from '@/components/ui';
import { CHROME } from '@/lib/copy/chrome';
import { dc } from '@/lib/copy/diagnosis';
import { assess, type Suggestion } from '@/lib/diagnosis/assess';
import {
  SYMPTOMS,
  WHERES,
  findingsOf,
  isClosed,
  mandateOf,
  type Block,
  type Case,
  type Confidence,
  type Entry,
  type EntryBody,
  type Refusal,
  type Symptom,
  type Where,
} from '@/lib/diagnosis/case';
import { nextStep, stepStates, type StepId } from '@/lib/diagnosis/playbooks';
import { PRACTICE_FAULTS, type PracticeFault } from '@/lib/diagnosis/practice';
import type { OpenCase as Mandate, UseCases } from '@/lib/hooks/useCases';
import type { UseKombiLink } from '@/lib/hooks/useKombiLink';
import { bitName, namesFor } from '@/lib/kombi/names';
import type { ProbeRecord } from '@/lib/kombi/probe';
import { KOMBI_VARIANTS, gaugesFor, type KombiVariant } from '@/lib/kombi/protocol';
import type { RefLoad } from '@/lib/refdata/load';

export type PracticeChoice = { variant: KombiVariant; fault: PracticeFault };

const CONFIDENCE_TONE: Record<Confidence, Tone> = { low: 'neutral', medium: 'secondary', high: 'primary' };

/**
 * A block as a pill: `lamp:B2.b5` as LAMP B2.b5, a plain block as its word. The lamp's key is a
 * literal - `B2.b5`, byte and bit - so it keeps its case inside the uppercase label.
 */
function BlockPill({ block }: { block: Block }) {
  const [head, tail] = block.split(':');
  if (tail === undefined) return <Pill tone="primary">{(CHROME.diag.block as Record<string, string>)[block] ?? block}</Pill>;
  if (head === 'needle') return <Pill tone="primary">{`${CHROME.diag.block.needle} ${tail}`}</Pill>;
  return (
    <Pill tone="primary">
      {CHROME.diag.block.lamp} <span className="font-mono normal-case tracking-normal">{tail}</span>
    </Pill>
  );
}

const unverifiedText = (key: string) => (dc().unverified as Record<string, string>)[key] ?? key;

export function CasePanel({
  kombi,
  cases,
  practiceIntent,
  practice,
  onPractice,
  lang,
  namesLoad,
}: {
  kombi: UseKombiLink;
  cases: UseCases;
  /** The PRACTICE box is ticked: the next CONNECT is to a simulated cluster. */
  practiceIntent: boolean;
  practice: PracticeChoice;
  onPractice: (next: PracticeChoice) => void;
  lang: 'ja' | 'en';
  namesLoad: RefLoad<'kombi-names'> | null;
}) {
  const c = dc();
  const current = cases.current;
  const sessionVariant = kombi.session?.variant ?? null;
  const variant = sessionVariant ?? current?.variant ?? (practiceIntent ? practice.variant : null);
  const names = namesFor(namesLoad?.ok ? namesLoad.doc : null, variant);
  const lampName = (key: string) => bitName(names, 'lamps', key, lang)?.text ?? null;

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto px-5 py-4">
      {cases.storeError && <p className="text-[10px] leading-snug text-amber-400">{c.storeFailed}</p>}

      {practiceIntent && <PracticeSetup value={practice} onChange={onPractice} locked={kombi.phase !== 'disconnected'} />}

      {current ? (
        <OpenCase k={current} kombi={kombi} cases={cases} variant={variant} lampName={lampName} />
      ) : (
        <>
          <NewCase
            variant={variant}
            lampName={lampName}
            onOpen={(m) => cases.open(m, { practice: kombi.sessionOpen ? kombi.practice : practiceIntent, variant })}
          />
          <CaseList cases={cases} />
        </>
      )}
    </div>
  );
}

/* --------------------------- PRACTICE: what is wrong --------------------------- */

/** What the simulated cluster is, and what is wrong with it. Set before CONNECT; fixed for the session. */
function PracticeSetup({ value, onChange, locked }: { value: PracticeChoice; onChange: (v: PracticeChoice) => void; locked: boolean }) {
  /* Connected: no longer a choice but a fact about this session - say which, and offer nothing. */
  if (locked) {
    return (
      <Section title={`${CHROME.diag.practice} · ${CHROME.diag.fault}`}>
        <div className="flex items-center gap-2">
          <Pill>{value.variant}</Pill>
          <Pill tone="caution">{CHROME.diag.practiceFault[value.fault]}</Pill>
        </div>
      </Section>
    );
  }
  return (
    <Section title={`${CHROME.diag.practice} · ${CHROME.diag.fault}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <select
          aria-label={CHROME.test.variant}
          className={FIELD}
          value={value.variant}
          onChange={(e) => onChange({ ...value, variant: e.target.value as KombiVariant })}
        >
          {KOMBI_VARIANTS.map((v) => (
            <option key={v} value={v} className="bg-slate-900">
              {v}
            </option>
          ))}
        </select>
        {PRACTICE_FAULTS.map((f) => (
          <Choice key={f} on={value.fault === f} onClick={() => onChange({ ...value, fault: f })}>
            {CHROME.diag.practiceFault[f]}
          </Choice>
        ))}
      </div>
    </Section>
  );
}

/* --------------------------------- a new case --------------------------------- */

function NewCase({ variant, lampName, onOpen }: { variant: KombiVariant | null; lampName: (key: string) => string | null; onOpen: (m: Mandate) => void }) {
  const c = dc();
  const [symptom, setSymptom] = useState<Symptom>('warning-lamp');
  const [where, setWhere] = useState<Where>('unknown');
  const [words, setWords] = useState('');
  const [subject, setSubject] = useState('');
  const subjects: string[] = symptom === 'warning-lamp' ? lampKeys(variant) : symptom === 'needle' ? gaugesFor(variant).map((g) => g.id) : [];
  const picked = subjects.includes(subject) ? subject : '';

  return (
    <Section title={CHROME.diag.newCase}>
      <p className="max-w-[70ch] text-[11px] leading-snug text-slate-400">{c.lead}</p>
      <div className="flex flex-col items-start gap-1">
        {SYMPTOMS.map((s) => (
          <Choice key={s} on={symptom === s} onClick={() => setSymptom(s)}>
            <span className={PROSE}>{c.symptom[s]}</span>
          </Choice>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
        {WHERES.map((w) => (
          <Choice key={w} on={where === w} onClick={() => setWhere(w)}>
            <span className={PROSE}>{c.where[w]}</span>
          </Choice>
        ))}
      </div>
      {subjects.length > 0 && (
        <label className="flex items-center gap-2 pt-1">
          <span className="text-[11px] text-slate-500">{symptom === 'needle' ? c.subjectNeedle : c.subjectLamp}</span>
          <select className={FIELD} value={picked} onChange={(e) => setSubject(e.target.value)}>
            <option value="" className="bg-slate-900">
              —
            </option>
            {subjects.map((x) => (
              <option key={x} value={x} className="bg-slate-900">
                {symptom === 'needle' ? x.toUpperCase() : subjectText(x, lampName)}
              </option>
            ))}
          </select>
        </label>
      )}
      <input
        className={`${FIELD} font-sans`}
        value={words}
        placeholder={c.wordsHint}
        aria-label={CHROME.diag.kind.mandate}
        maxLength={200}
        onChange={(e) => setWords(e.target.value)}
      />
      <div className="flex items-center gap-4">
        <TextButton Icon={Plus} onClick={() => onOpen({ symptom, where, words: words.trim(), subject: picked || null })}>
          {CHROME.diag.newCase}
        </TextButton>
        <span className="text-[10px] text-slate-600">{c.localOnly}</span>
      </div>
    </Section>
  );
}

/* --------------------------------- the list --------------------------------- */

function CaseList({ cases }: { cases: UseCases }) {
  const c = dc();
  if (cases.list.length === 0) return null;
  return (
    <Section title={CHROME.diag.cases}>
      <ul className="flex flex-col gap-1">
        {cases.list.map((k) => {
          const m = mandateOf(k);
          const last = findingsOf(k).at(-1);
          return (
            <li key={k.id} className="flex min-w-0 items-center gap-3 rounded bg-slate-900 px-2 py-1.5">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => cases.select(k.id)}>
                <span className="shrink-0 font-mono text-[10px] text-slate-500">{new Date(k.createdAt).toISOString().slice(0, 10)}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-slate-300">{m ? m.words || c.symptom[m.symptom] : k.id}</span>
              </button>
              {k.practice && <Pill tone="caution">{CHROME.diag.practice}</Pill>}
              {last && <BlockPill block={last.block} />}
              <Pill tone={isClosed(k) ? 'neutral' : 'ok'}>{isClosed(k) ? CHROME.diag.closed : CHROME.diag.open}</Pill>
              <TextButton Icon={Trash2} tone="danger" aria-label={CHROME.diag.delete} title={CHROME.diag.delete} onClick={() => cases.remove(k.id)}>
                {null}
              </TextButton>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/* --------------------------------- the open case --------------------------------- */

function OpenCase({
  k,
  kombi,
  cases,
  variant,
  lampName,
}: {
  k: Case;
  kombi: UseKombiLink;
  cases: UseCases;
  variant: KombiVariant | null;
  lampName: (key: string) => string | null;
}) {
  const c = dc();
  const m = mandateOf(k);
  const closed = isClosed(k);
  const steps = stepStates(k);
  const next = nextStep(k);
  const [picked, setPicked] = useState<string | null>(null);
  const open = picked && steps.some((s) => s.id === picked) ? picked : next;
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const suggestions = assess(k);
  const findings = findingsOf(k);
  const stepCopy = c.steps as Record<string, { title: string; how: string } | undefined>;

  const say = (r: { ok: true } | { ok: false; reason: Refusal }) => setRefusal(r.ok ? null : r.reason);

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-3">
          <TextButton Icon={ArrowLeft} tone="neutral" onClick={() => cases.select(null)}>
            {CHROME.diag.back}
          </TextButton>
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-600">{k.id}</span>
          {k.practice && <Pill tone="caution">{CHROME.diag.practice}</Pill>}
          {k.variant && <Pill>{k.variant}</Pill>}
          <TextButton tone="neutral" onClick={() => say(cases.add({ kind: 'status', status: closed ? 'open' : 'closed' }))}>
            {closed ? CHROME.diag.reopen : CHROME.diag.close}
          </TextButton>
        </div>
        {m && (
          <p className="text-xs leading-snug text-slate-200">
            {m.words || c.symptom[m.symptom]}
            <span className="ml-2 text-[11px] text-slate-500">
              {m.words ? `${c.symptom[m.symptom]} · ` : ''}
              {c.where[m.where]}
              {m.subject && ` · ${m.symptom === 'needle' ? m.subject.toUpperCase() : subjectText(m.subject, lampName)}`}
            </span>
          </p>
        )}
      </div>

      <DriveStatus kombi={kombi} notice={refusal ? c.refused[refusal] : null} />

      <Section title={CHROME.diag.plan}>
        <ol className="flex flex-col gap-1">
          {steps.map((s) => {
            const isOpen = s.id === open && !closed;
            const copy = stepCopy[s.id];
            return (
              <li key={s.id} className={`rounded px-2 py-1.5 ${isOpen ? 'bg-slate-900' : ''}`}>
                <button type="button" className="flex w-full min-w-0 items-center gap-2 text-left" onClick={() => setPicked(s.id)} aria-expanded={isOpen}>
                  <span className="w-[68px] shrink-0">
                    {s.state === 'done' ? <Pill tone="ok">{CHROME.diag.done}</Pill> : s.state === 'skipped' ? <Pill>{CHROME.diag.skipped}</Pill> : null}
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-[11px] ${isOpen ? 'text-slate-200' : s.state === 'todo' ? 'text-slate-400' : 'text-slate-500'}`}>
                    {copy?.title ?? s.id}
                  </span>
                </button>
                {isOpen && copy && (
                  <div className="flex flex-col gap-2 pt-1.5 min-[900px]:pl-[76px]">
                    <p className="max-w-[70ch] text-[11px] leading-snug text-slate-400">{copy.how}</p>
                    <StepAction step={s.id as StepId} k={k} kombi={kombi} cases={cases} variant={variant} lampName={lampName} say={say} />
                    {s.state === 'todo' && (
                      <TextButton Icon={SkipForward} tone="neutral" className="self-start" onClick={() => say(cases.add({ kind: 'step', step: s.id, state: 'skipped' }))}>
                        {CHROME.diag.skip}
                      </TextButton>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </Section>

      <Section title={CHROME.diag.suggestion}>
        {suggestions.length === 0 ? (
          <p className="text-[11px] text-slate-500">{c.noSuggestion}</p>
        ) : (
          <>
            {suggestions.slice(0, 3).map((s) => (
              <Verdict
                key={`${s.rule}:${s.block}`}
                block={s.block}
                confidence={s.confidence}
                text={c.rule[s.rule]}
                evidence={s.evidence}
                unverified={s.unverified}
                action={
                  kept(s, findings) ? (
                    <Pill tone="ok">{CHROME.diag.kept}</Pill>
                  ) : (
                    <TextButton Icon={Check} disabled={closed} onClick={() => say(cases.add(asFinding(s)))}>
                      {CHROME.diag.keep}
                    </TextButton>
                  )
                }
              />
            ))}
            <p className="text-[10px] text-slate-600">{c.suggestionNote}</p>
          </>
        )}
      </Section>

      {findings.length > 0 && (
        <Section title={CHROME.diag.findings}>
          {findings.map((f) => (
            <Verdict key={f.id} block={f.block} confidence={f.confidence} text={f.text} evidence={f.evidence} unverified={f.unverified} />
          ))}
        </Section>
      )}

      <Section title={CHROME.diag.log}>
        <ul className="flex flex-col gap-0.5">
          {k.entries.map((e) => (
            <li key={e.id} className="flex min-w-0 items-baseline gap-2 font-mono text-[10px]">
              <span className="w-8 shrink-0 text-slate-600">{e.id}</span>
              <span className="w-[68px] shrink-0 text-slate-500">{CHROME.diag.kind[e.kind]}</span>
              {e.by === 'chat' && <span className="shrink-0 text-indigo-400">{CHROME.diag.ai}</span>}
              <span className="min-w-0 flex-1 truncate text-slate-400" title={entryLine(e)}>
                {entryLine(e)}
              </span>
            </li>
          ))}
        </ul>
        {!closed && <NoteBox onAdd={(text) => say(cases.add({ kind: 'note', text }))} />}
      </Section>
    </>
  );
}

/** Whether this suggestion is already a finding: the same block, resting on the same entries. */
function kept(s: Suggestion, findings: readonly { block: Block; evidence: readonly string[] }[]): boolean {
  const on = [...s.evidence].sort().join(' ');
  return findings.some((f) => f.block === s.block && [...f.evidence].sort().join(' ') === on);
}

/** The words a suggestion is kept in are the rule's, in the language it was kept in. */
function asFinding(s: Suggestion): EntryBody {
  return { kind: 'finding', block: s.block, confidence: s.confidence, text: dc().rule[s.rule], evidence: s.evidence, unverified: [...s.unverified] };
}

/** A block, how sure, why, on what - and what was not checked. A suggestion and a finding read alike. */
function Verdict({
  block,
  confidence,
  text,
  evidence,
  unverified,
  action,
}: {
  block: Block;
  confidence: Confidence;
  text: string;
  evidence: readonly string[];
  unverified: readonly string[];
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 rounded bg-slate-900 px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <BlockPill block={block} />
        <Pill tone={CONFIDENCE_TONE[confidence]}>{CHROME.diag.confidence[confidence]}</Pill>
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-600">{evidence.join(' ')}</span>
        {action}
      </div>
      <p className="text-[11px] leading-snug text-slate-300">{text}</p>
      {unverified.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <MicroLabel className="text-slate-600">{CHROME.diag.notChecked}</MicroLabel>
          {unverified.map((u) => (
            <p key={u} className="text-[10px] leading-snug text-slate-500">
              <span className="mr-1 text-slate-600">—</span>
              {unverifiedText(u)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function NoteBox({ onAdd }: { onAdd: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form
      className="flex items-center gap-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text.trim());
        setText('');
      }}
    >
      <input className={`${FIELD} min-w-0 flex-1 font-sans`} value={text} maxLength={400} aria-label={CHROME.diag.note} onChange={(e) => setText(e.target.value)} />
      <TextButton Icon={Plus} type="submit" disabled={!text.trim()}>
        {CHROME.diag.note}
      </TextButton>
    </form>
  );
}

/** What an entry holds, on one line: its keys and values, never a sentence the record did not hold. */
function entryLine(e: Entry): string {
  const tags = (conditions: readonly string[]) => (conditions.length ? ` · ${conditions.join(' ')}` : '');
  switch (e.kind) {
    case 'mandate':
      return `${e.symptom} · ${e.where}${e.subject ? ` · ${e.subject}` : ''}${e.words ? ` · ${e.words}` : ''}`;
    case 'plan':
      return e.steps.join(' → ');
    case 'step':
      return `${e.step} ${e.state}`;
    case 'probe':
      return `${probeLine(e.probe)}${tags(e.conditions)}`;
    case 'link':
      return `${e.code}${e.silence ? ` · ${e.silence}` : ''}`;
    case 'sighting':
      return `${e.item} ${CHROME.diag.appearance[e.appearance]}${tags(e.conditions)}${e.during ? ` · ${e.during}` : ''}`;
    case 'measure':
      return `${e.point} ${e.value} ${e.unit}${tags(e.conditions)}`;
    case 'ask':
    case 'note':
      return e.text;
    case 'answer':
      return `${e.to} · ${e.text}`;
    case 'fact':
      return `${e.text} · ${e.evidence.join(' ')}`;
    case 'finding':
      return `${e.block} ${e.confidence} · ${e.evidence.join(' ')}`;
    case 'status':
      return e.status;
  }
}

function probeLine(p: ProbeRecord): string {
  if (!p.ok) return `${p.kind} ${p.what} ${CHROME.test.failed} ${p.failure.code}`;
  switch (p.kind) {
    case 'analog':
      return `analog ${p.bytes}`;
    case 'hold':
      return `hold ${p.target} ${Math.round(p.result.heldMs / 1000)} s ${p.result.ended}`;
    case 'cycle':
      return `cycle ${p.gauge} ×${p.result.sweeps} ${p.result.ended}`;
    case 'watch': {
      const s = p.summary;
      const moved = [
        ...(s.inputs?.changed ?? []).map((b) => `${b.key}×${b.changes}`),
        ...(s.analog?.bytes ?? []).filter((b) => b.changes > 0).map((b) => `${b.key} ${b.min}–${b.max}`),
      ];
      return `watch ${s.rounds} · ${moved.length ? `${CHROME.diag.moved} ${moved.join(' ')}` : CHROME.diag.nothingMoved} · ${CHROME.diag.quiet} ${s.quiet.length}${s.identChanged ? ` · ${CHROME.diag.identChanged}` : ''}`;
    }
  }
}
