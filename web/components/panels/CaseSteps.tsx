'use client';

/**
 * CASE: the one thing each step of a playbook asks for (lib/diagnosis/playbooks.ts).
 *
 * A step either drives the cluster and asks how it looked (HOLD, CYCLE), reads it over and over
 * (WATCH), reads it once (READ), or takes down what a person saw or measured. Nothing here builds a
 * telegram: every button calls the hook the checks use (useKombiLink), and through it the one gate.
 * What a step is waiting for - CONNECT, ON THE BENCH - is drawn beside its button, not in a tooltip.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, Gauge, Lightbulb, Play, Plus, Radio, Ruler, Square } from 'lucide-react';
import { MicroLabel, Pill, TextButton } from '@/components/ui';
import { CHROME } from '@/lib/copy/chrome';
import { dc } from '@/lib/copy/diagnosis';
import { WHERES, mandateOf, type Case, type EntryBody, type Refusal } from '@/lib/diagnosis/case';
import { STEP_NEEDS, type StepId } from '@/lib/diagnosis/playbooks';
import { lampLook, needleLook } from '@/lib/diagnosis/practice';
import type { UseCases } from '@/lib/hooks/useCases';
import type { UseKombiLink } from '@/lib/hooks/useKombiLink';
import { lampKey } from '@/lib/kombi/checks';
import { CONDITIONS, UNITS, appearancesFor, validMeasurement, type Appearance, type Condition, type SubjectKind, type Unit } from '@/lib/kombi/observe';
import { gaugesFor, lampBits, type GaugeId, type KombiVariant } from '@/lib/kombi/protocol';

export const FIELD = 'rounded bg-slate-800 px-2 py-1 font-mono text-[11px] text-slate-200 outline-none focus:ring-1 focus:ring-blue-500';
/** Prose inside a button: the reader's language at the data size, not a tracked uppercase label. */
export const PROSE = 'font-sans text-[11px] font-normal normal-case tracking-normal';

export type Said = (r: { ok: true } | { ok: false; reason: Refusal }) => void;

export const lampKeys = (variant: KombiVariant | null) => (variant ? lampBits(variant).map((l) => lampKey(l.byte, l.bit)) : []);

export const subjectText = (key: string, lampName: (key: string) => string | null) => {
  const n = lampName(key);
  return n ? `${key} · ${n}` : key;
};

/** One of several, as text: the chosen one is blue, the rest recede. */
export function Choice({ on, disabled, onClick, children }: { on: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <TextButton tone={on ? 'primary' : 'neutral'} disabled={disabled} onClick={onClick} aria-pressed={on}>
      {children}
    </TextButton>
  );
}

/* ------------------------- what is being driven or watched now ------------------------- */

/**
 * One reserved row: what the tool is doing to the cluster this second, who asked, and how to end it.
 * It stays at the top of the pane while the plan scrolls under it: a lamp held lit is not something
 * to lose sight of three steps down. With nothing running it holds why the last entry was not
 * taken - one reserved row for both, so neither moves the plan under the pointer.
 *
 * `-top-4`: the pane pads its top by 16px, and a row stuck at 0 leaves that strip showing the rows
 * scrolling behind it.
 */
export function DriveStatus({ kombi, notice }: { kombi: UseKombiLink; notice: string | null }) {
  const d = kombi.driving;
  const w = kombi.watching;
  const by = d?.by ?? w?.by;
  return (
    <div className="sticky -top-4 z-10 flex h-7 shrink-0 items-center gap-3 bg-slate-950">
      {by === 'chat' && <Pill tone="secondary">{CHROME.diag.ai}</Pill>}
      {d && (
        <>
          <span className="animate-pulse font-mono text-[11px] text-amber-400">
            {d.kind === 'hold'
              ? `${CHROME.diag.holding} ${d.target === 'all-lamps' ? CHROME.diag.item['all-lamps'] : d.target} · ${Math.round(d.durationMs / 1000)} s`
              : `${CHROME.diag.cycling} ${d.gauge.toUpperCase()} · ${d.sweep}/${d.times}`}
          </span>
          <TextButton Icon={Square} tone="destructive" onClick={kombi.endDrive}>
            {CHROME.diag.end}
          </TextButton>
        </>
      )}
      {w && (
        <>
          <span className="animate-pulse font-mono text-[11px] text-amber-400">
            {CHROME.diag.watching} · {w.rounds} · {Math.round(w.plan.durationMs / 1000)} s
          </span>
          <TextButton Icon={Square} tone="neutral" onClick={kombi.endWatch}>
            {CHROME.diag.end}
          </TextButton>
        </>
      )}
      {!d && !w && notice && <span className="min-w-0 truncate text-[10px] text-red-400">{notice}</span>}
    </div>
  );
}

/* --------------------------------- one step's action --------------------------------- */

type StepProps = {
  step: StepId;
  k: Case;
  kombi: UseKombiLink;
  cases: UseCases;
  variant: KombiVariant | null;
  lampName: (key: string) => string | null;
  say: Said;
};

type Gated = StepProps & { blocked: string | null; idle: boolean };

export function StepAction(p: StepProps) {
  const { step, k, kombi, cases, say } = p;
  const c = dc();
  const m = mandateOf(k);
  const need = STEP_NEEDS[step];
  const blocked = need !== 'nothing' && !kombi.sessionOpen ? c.needsSession : need === 'bench' && !kombi.session?.benchConfirmed ? c.needsBench : null;
  const idle = kombi.running === null && kombi.stepping === null && kombi.driving === null;

  switch (step) {
    case 'where':
      return (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {WHERES.filter((w) => w !== 'unknown').map((w) => (
            <Choice key={w} on={m?.where === w} onClick={() => m && say(cases.add({ kind: 'mandate', symptom: m.symptom, words: m.words, subject: m.subject, where: w }))}>
              <span className={PROSE}>{c.where[w]}</span>
            </Choice>
          ))}
        </div>
      );
    case 'analog':
      return (
        <Act blocked={blocked}>
          <TextButton
            Icon={Play}
            disabled={!!blocked || !idle}
            onClick={async () => {
              const r = await kombi.readAnalog();
              if (r) say(cases.addProbe(r));
            }}
          >
            {CHROME.diag.read}
          </TextButton>
        </Act>
      );
    case 'hold-subject':
    case 'hold-neighbour':
    case 'hold-all':
      return <HoldStep {...p} blocked={blocked} idle={idle} />;
    case 'cycle-subject':
    case 'cycle-neighbour':
      return <CycleStep {...p} blocked={blocked} idle={idle} />;
    case 'look-backlight':
      return (
        <Looked
          kind="backlight"
          onAnswer={(a, conditions) => say(cases.add({ kind: 'sighting', item: 'backlight', subject: 'backlight', appearance: a, conditions, during: null, said: null }))}
        />
      );
    case 'watch-idle':
    case 'watch-provoked':
      return <WatchStep {...p} blocked={blocked} idle={idle} />;
    case 'measure-supply':
      return <MeasureStep onAdd={(body) => say(cases.add(body))} />;
  }
}

/** A step's control with, beside it, the one thing it is waiting for. */
function Act({ blocked, children }: { blocked: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {children}
      {blocked && <span className="text-[10px] text-amber-400">{blocked}</span>}
    </div>
  );
}

/** What a person can say they were doing at the time. */
function Conditions({ value, onChange, disabled }: { value: Condition[]; onChange: (v: Condition[]) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1" title={dc().conditionsHint}>
      {CONDITIONS.map((x) => {
        const on = value.includes(x);
        return (
          <label key={x} className={`flex items-center gap-1.5 ${disabled ? '' : 'cursor-pointer'}`}>
            <input type="checkbox" className="h-3 w-3 accent-blue-500" checked={on} disabled={disabled} onChange={() => onChange(on ? value.filter((v) => v !== x) : [...value, x])} />
            <MicroLabel as="span" className={on ? 'text-blue-400' : ''}>
              {CHROME.diag.condition[x]}
            </MicroLabel>
          </label>
        );
      })}
    </div>
  );
}

/** How it looked: the conditions, then one button per answer this kind of thing can give. */
function Looked({
  kind,
  enabled = true,
  hint = null,
  onAnswer,
}: {
  kind: SubjectKind;
  enabled?: boolean;
  /** PRACTICE: what a person would see on a real one. */
  hint?: Appearance | null;
  onAnswer: (a: Appearance, conditions: Condition[]) => void;
}) {
  const c = dc();
  const [conditions, setConditions] = useState<Condition[]>([]);
  return (
    <div className={`flex flex-col gap-1.5 ${enabled ? '' : 'opacity-60'}`}>
      <Conditions value={conditions} onChange={setConditions} disabled={!enabled} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Eye className="size-3 text-slate-500" aria-hidden="true" />
        <span className="text-[11px] text-slate-500">{c.askLook}</span>
        {appearancesFor(kind).map((a) => (
          <TextButton key={a} tone={a === 'steady' ? 'ok' : 'destructive'} disabled={!enabled} onClick={() => onAnswer(a, conditions)}>
            {CHROME.diag.appearance[a]}
          </TextButton>
        ))}
      </div>
      {/* Reserved: the hint arrives a moment after the lamp lights. */}
      <p className="h-[14px] truncate text-[10px] leading-[14px] text-amber-400">{hint ? c.practiceLook(CHROME.diag.appearance[hint]) : ''}</p>
    </div>
  );
}

/**
 * HOLD: light it, and ask how it looks while it is lit. The answer ends the hold - a lamp is not
 * left burning for an answer already given - and is recorded against that hold.
 */
function HoldStep({ step, k, kombi, cases, variant, lampName, say, blocked, idle }: Gated) {
  const subject = mandateOf(k)?.subject ?? null;
  const keys = lampKeys(variant);
  const offered = step === 'hold-subject' ? keys : keys.filter((x) => x !== subject);
  const [choice, setChoice] = useState('');
  const item =
    step === 'hold-all'
      ? 'all-lamps'
      : offered.includes(choice)
        ? choice
        : step === 'hold-subject' && subject && offered.includes(subject)
          ? subject
          : (offered[0] ?? '');
  /* The hold in progress resolves to the id of its entry in the case, or null when it was refused. */
  const pending = useRef<Promise<string | null> | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const [hint, setHint] = useState<Appearance | null>(null);
  const holding = kombi.driving?.kind === 'hold' && kombi.driving.target === item;
  const { practiceLooks } = kombi;

  /* PRACTICE says what a person would see, once the lamp is lit. Null on a real cluster. */
  useEffect(() => {
    if (holding) setHint(lampLook(practiceLooks(), item));
  }, [holding, item, practiceLooks]);

  const start = () => {
    const [byte, bit] = item === 'all-lamps' ? [0, 0] : (item.match(/\d+/g) ?? []).map(Number);
    setHint(null);
    setHeld(item);
    pending.current = kombi.hold(item === 'all-lamps' ? { kind: 'all-lamps' } : { kind: 'lamp', byte: byte!, bit: bit! }, undefined).then((r) => {
      if (!r) {
        setHeld(null);
        return null;
      }
      const added = cases.addProbe(r);
      say(added);
      if (!r.ok) setHeld(null);
      return added.ok && r.ok ? added.entry.id : null;
    });
  };

  const answer = async (a: Appearance, conditions: Condition[]) => {
    if (holding) kombi.endDrive();
    const during = await pending.current;
    say(cases.add({ kind: 'sighting', item, subject: 'lamp', appearance: a, conditions, during, said: null }));
    setHeld(null);
    setHint(null);
  };

  return (
    <>
      <Act blocked={blocked}>
        {step !== 'hold-all' && (
          <select className={FIELD} aria-label={dc().subjectLamp} value={item} disabled={holding} onChange={(e) => setChoice(e.target.value)}>
            {offered.map((x) => (
              <option key={x} value={x} className="bg-slate-900">
                {subjectText(x, lampName)}
              </option>
            ))}
          </select>
        )}
        <TextButton Icon={Lightbulb} disabled={!!blocked || !idle || !item} onClick={start}>
          {step === 'hold-all' ? CHROME.diag.holdAll : CHROME.diag.hold}
        </TextButton>
      </Act>
      <Looked kind="lamp" enabled={held === item} hint={hint} onAnswer={(a, conditions) => void answer(a, conditions)} />
    </>
  );
}

/** CYCLE: sweep the needle, then ask how it moved. */
function CycleStep({ step, k, kombi, cases, variant, say, blocked, idle }: Gated) {
  const subject = mandateOf(k)?.subject ?? null;
  const gauges: GaugeId[] = gaugesFor(variant).map((g) => g.id);
  const offered = step === 'cycle-subject' ? gauges : gauges.filter((g) => g !== subject);
  const [choice, setChoice] = useState('');
  const gauge: GaugeId | undefined =
    offered.find((g) => g === choice) ?? (step === 'cycle-subject' ? offered.find((g) => g === subject) : undefined) ?? offered[0];
  const [swept, setSwept] = useState<{ gauge: GaugeId; entry: string | null; hint: Appearance | null } | null>(null);

  const start = async () => {
    if (!gauge) return;
    setSwept(null);
    const r = await kombi.cycle(gauge, 1);
    if (!r) return;
    const added = cases.addProbe(r);
    say(added);
    if (r.ok) setSwept({ gauge, entry: added.ok ? added.entry.id : null, hint: needleLook(kombi.practiceLooks(), gauge) });
  };

  return (
    <>
      <Act blocked={blocked}>
        <select className={FIELD} aria-label={dc().subjectNeedle} value={gauge ?? ''} onChange={(e) => setChoice(e.target.value)}>
          {offered.map((g) => (
            <option key={g} value={g} className="bg-slate-900">
              {CHROME.test.gauge[g]}
            </option>
          ))}
        </select>
        <TextButton Icon={Gauge} disabled={!!blocked || !idle || !gauge} onClick={() => void start()}>
          {CHROME.diag.cycle}
        </TextButton>
      </Act>
      <Looked
        kind="needle"
        enabled={!!swept && swept.gauge === gauge}
        hint={swept?.gauge === gauge ? swept.hint : null}
        onAnswer={(a, conditions) => {
          if (!swept) return;
          say(cases.add({ kind: 'sighting', item: swept.gauge, subject: 'needle', appearance: a, conditions, during: swept.entry, said: null }));
          setSwept(null);
        }}
      />
    </>
  );
}

/** WATCH: read over and over and count. The provoked one records what the person was doing meanwhile. */
function WatchStep({ step, kombi, cases, say, blocked }: Gated) {
  const provoked = step === 'watch-provoked';
  const [conditions, setConditions] = useState<Condition[]>(['tap']);
  const busy = kombi.watching !== null;
  return (
    <>
      {provoked && <Conditions value={conditions} onChange={setConditions} disabled={busy} />}
      <Act blocked={blocked}>
        <TextButton
          Icon={Radio}
          tone="secondary"
          disabled={!!blocked || busy || kombi.running !== null || kombi.stepping !== null || (provoked && conditions.length === 0)}
          onClick={async () => {
            const r = await kombi.watch();
            if (r) say(cases.addProbe(r, provoked ? conditions : []));
          }}
        >
          {CHROME.diag.watch}
        </TextButton>
      </Act>
    </>
  );
}

/** A value a person read off a meter: where, how much, and what they were doing to the board. */
function MeasureStep({ onAdd }: { onAdd: (body: Extract<EntryBody, { kind: 'measure' }>) => void }) {
  const [point, setPoint] = useState('supply');
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState<Unit>('V');
  const [conditions, setConditions] = useState<Condition[]>([]);
  const m = { point: point.trim(), value: Number(value), unit, conditions };
  const ok = value.trim() !== '' && validMeasurement(m);
  return (
    <div className="flex flex-col gap-1.5">
      <Conditions value={conditions} onChange={setConditions} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Ruler className="size-3 text-slate-500" aria-hidden="true" />
        <input className={`${FIELD} w-28`} value={point} maxLength={40} aria-label={CHROME.diag.point} onChange={(e) => setPoint(e.target.value)} />
        <input className={`${FIELD} w-20`} value={value} inputMode="decimal" aria-label={CHROME.diag.measure} onChange={(e) => setValue(e.target.value)} />
        <select className={FIELD} value={unit} aria-label={CHROME.diag.unit} onChange={(e) => setUnit(e.target.value as Unit)}>
          {UNITS.map((u) => (
            <option key={u} value={u} className="bg-slate-900">
              {u}
            </option>
          ))}
        </select>
        <TextButton
          Icon={Plus}
          disabled={!ok}
          onClick={() => {
            onAdd({ kind: 'measure', ...m, said: null });
            setValue('');
          }}
        >
          {CHROME.diag.add}
        </TextButton>
      </div>
    </div>
  );
}
