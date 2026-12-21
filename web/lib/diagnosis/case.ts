/**
 * A CASE: one fault being tracked down, as a record that only grows.
 *
 *   mandate   the symptom in the owner's words, and where it happens (car / bench)
 *   plan      the steps the playbook proposes for it (playbooks.ts)
 *   step      a step marked done or skipped
 *   probe     what the cluster was asked and what it answered (lib/kombi/probe.ts), with what the
 *             person was doing to the board at the time
 *   link      a CONNECT that got no answer, and where the line went quiet
 *   sighting  how a thing looked to a person, in the tool's vocabulary (lib/kombi/observe.ts)
 *   measure   a number a person read off their meter, at a point they named
 *   ask / answer / note
 *   fact      a statement that points at the entries it rests on
 *   finding   where the fault is thought to be - a block, how sure, the evidence, and WHAT WAS NOT
 *             CHECKED
 *   status    open / closed
 *
 * The same kinds, and the same `by`, as MONITORING's notebook, so an assistant that has worked a
 * case in one app works one the same way in the other. Only the shapes are shared: MONITORING's
 * engine needs a DME on the line, and a cluster on a bench has none.
 *
 * Three rules, enforced by `append` and not left to whoever writes an entry - a screen, or an
 * assistant's tool (the tools call this same function):
 *
 *   1. Nothing is changed or removed. A correction is a new entry.
 *   2. A fact or a finding must point at evidence that EXISTS in this case and is the kind of entry
 *      that can be evidence: something read, seen, measured or answered. A finding cannot rest on
 *      a note, a plan, or another finding.
 *   3. A finding must say what was not checked. On a bench there is always something - the car's
 *      side, a pin nobody measured - and a finding that names none has not looked.
 *
 * A case holds no VIN and no chip bytes. It is about a board, and it is the thing an assistant
 * reads.
 */

import type { LineSilence } from '@/lib/kombi/kombiLink';
import type { Appearance, Condition, Measurement, SubjectKind } from '@/lib/kombi/observe';
import { APPEARANCES, CONDITIONS, appearancesFor, validMeasurement } from '@/lib/kombi/observe';
import type { Actor, ProbeRecord } from '@/lib/kombi/probe';
import { GAUGE_IDS, type GaugeId, type KombiVariant } from '@/lib/kombi/protocol';

/** The symptoms this tool has a playbook for. */
export const SYMPTOMS = ['warning-lamp', 'backlight', 'needle', 'restart'] as const;
export type Symptom = (typeof SYMPTOMS)[number];

/** Where the owner sees it. `bench` means it shows on the bench too - which is half the diagnosis. */
export const WHERES = ['car', 'bench', 'both', 'unknown'] as const;
export type Where = (typeof WHERES)[number];

/**
 * Where a fault can be, as far as a bench and a K-line can tell. A BLOCK, not a part: which
 * component on the board is a measurement with a meter, and belongs to the board map
 * (lib/domain/clusterBoard.ts) once someone has measured one.
 *
 *   car-side       not the cluster: its inputs in the car (a sender, a wire, another module)
 *   bench-wiring   not the cluster: the cable, the supply or the bench's own wires
 *   connector      the cluster's connector and its solder joints
 *   supply         the supply's way in and the regulator behind it
 *   mcu            the processor and what drives every output at once
 *   eeprom         the chip this tool reads and writes in CHIP mode
 *   lamp:<B2.b5>   one lamp's own circuit
 *   needle:<id>    one needle's own movement
 *   backlight      the illumination and its dimming
 *   lcd            the display
 *   sounder        the gong and the piezo
 */
export const PLAIN_BLOCKS = ['car-side', 'bench-wiring', 'connector', 'supply', 'mcu', 'eeprom', 'backlight', 'lcd', 'sounder'] as const;
export type Block = (typeof PLAIN_BLOCKS)[number] | `lamp:${string}` | `needle:${GaugeId}`;

const LAMP_KEY = /^B[1-9]\.b[0-7]$/;

export function isBlock(x: string): x is Block {
  if ((PLAIN_BLOCKS as readonly string[]).includes(x)) return true;
  if (x.startsWith('lamp:')) return LAMP_KEY.test(x.slice(5));
  if (x.startsWith('needle:')) return (GAUGE_IDS as readonly string[]).includes(x.slice(7));
  return false;
}

export const CONFIDENCES = ['low', 'medium', 'high'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

type Base = { id: string; at: number; by: Actor };

export type PlanStep = { id: string; state: 'todo' | 'done' | 'skipped' };

export type EntryBody =
  | { kind: 'mandate'; symptom: Symptom; where: Where; words: string; subject: string | null }
  | { kind: 'plan'; steps: string[] }
  | { kind: 'step'; step: string; state: 'done' | 'skipped' }
  | { kind: 'probe'; probe: ProbeRecord; conditions: Condition[] }
  | { kind: 'link'; code: string; silence: LineSilence | null }
  | {
      kind: 'sighting';
      /** `B2.b5`, `all-lamps`, a gauge id, `backlight`, `display`, `gong`, `cluster`. */
      item: string;
      subject: SubjectKind;
      appearance: Appearance;
      conditions: Condition[];
      /** The probe entry it was seen during - the hold or the cycle - when there was one. */
      during: string | null;
      /** The person's own words, when an assistant recorded it for them. */
      said: string | null;
    }
  | ({ kind: 'measure'; said: string | null } & Measurement)
  | { kind: 'ask'; text: string }
  | { kind: 'answer'; to: string; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'fact'; text: string; evidence: string[] }
  | { kind: 'finding'; block: Block; confidence: Confidence; text: string; evidence: string[]; unverified: string[] }
  | { kind: 'status'; status: 'open' | 'closed' };

export type Entry = Base & EntryBody;
export type EntryKind = Entry['kind'];

export type Case = {
  id: string;
  createdAt: number;
  /** PRACTICE cases are kept apart: what a simulated cluster showed is not a record of a board. */
  practice: boolean;
  /** The variant IDENT named when the case was opened, if a cluster was connected. */
  variant: KombiVariant | null;
  entries: Entry[];
};

/** The kinds of entry a fact or a finding may rest on. */
export const EVIDENCE_KINDS: readonly EntryKind[] = ['probe', 'link', 'sighting', 'measure', 'answer'];

export type Refusal =
  | 'closed'
  | 'empty-text'
  | 'no-evidence'
  | 'evidence-unknown'
  | 'evidence-not-evidence'
  | 'no-unverified'
  | 'bad-block'
  | 'bad-value'
  | 'unknown-step'
  | 'unknown-entry';

export type Appended = { ok: true; case: Case; entry: Entry } | { ok: false; reason: Refusal };

const TEXT_MAX = 600;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);

export function newCase(init: { id: string; at: number; practice: boolean; variant: KombiVariant | null }): Case {
  return { id: init.id, createdAt: init.at, practice: init.practice, variant: init.variant, entries: [] };
}

type Of<K extends EntryKind> = Extract<Entry, { kind: K }>;

/** The latest entry of a kind, or null. */
function latest<K extends EntryKind>(c: Case, kind: K): Of<K> | null {
  for (let i = c.entries.length - 1; i >= 0; i--) {
    const e = c.entries[i]!;
    if (e.kind === kind) return e as Of<K>;
  }
  return null;
}

export const mandateOf = (c: Case) => latest(c, 'mandate');
export const isClosed = (c: Case) => latest(c, 'status')?.status === 'closed';
export const entryById = (c: Case, id: string) => c.entries.find((e) => e.id === id) ?? null;
export const findingsOf = (c: Case) => c.entries.filter((e): e is Extract<Entry, { kind: 'finding' }> => e.kind === 'finding');

/** The plan as it stands: the latest plan's steps, each with the latest mark made on it. */
export function planOf(c: Case): PlanStep[] {
  const plan = latest(c, 'plan');
  if (!plan) return [];
  const at = c.entries.indexOf(plan);
  const marks = new Map<string, 'done' | 'skipped'>();
  for (const e of c.entries.slice(at + 1)) if (e.kind === 'step') marks.set(e.step, e.state);
  return plan.steps.map((id) => ({ id, state: marks.get(id) ?? 'todo' }));
}

/** `e7` - in order, unique within a case. */
const nextId = (c: Case) => `e${c.entries.length + 1}`;

function checkEvidence(c: Case, ids: readonly string[]): Refusal | null {
  if (ids.length === 0) return 'no-evidence';
  for (const id of ids) {
    const e = entryById(c, id);
    if (!e) return 'evidence-unknown';
    if (!EVIDENCE_KINDS.includes(e.kind)) return 'evidence-not-evidence';
  }
  return null;
}

/** What is wrong with a body, or null. The whole of rules 2 and 3, and the shape of each kind. */
function refusalFor(c: Case, b: EntryBody): Refusal | null {
  switch (b.kind) {
    case 'mandate':
      return (SYMPTOMS as readonly string[]).includes(b.symptom) && (WHERES as readonly string[]).includes(b.where) ? null : 'bad-value';
    case 'plan':
      return b.steps.length > 0 && b.steps.length <= 40 ? null : 'bad-value';
    case 'step':
      return planOf(c).some((s) => s.id === b.step) ? null : 'unknown-step';
    case 'probe':
    case 'link':
      return null;
    case 'sighting':
      if (!(APPEARANCES as readonly string[]).includes(b.appearance)) return 'bad-value';
      if (!appearancesFor(b.subject).includes(b.appearance)) return 'bad-value';
      if (!b.conditions.every((x) => (CONDITIONS as readonly string[]).includes(x))) return 'bad-value';
      if (b.during !== null && entryById(c, b.during)?.kind !== 'probe') return 'unknown-entry';
      return b.item.trim() ? null : 'empty-text';
    case 'measure':
      return validMeasurement(b) ? null : 'bad-value';
    case 'answer':
      if (entryById(c, b.to)?.kind !== 'ask') return 'unknown-entry';
      return clean(b.text) ? null : 'empty-text';
    case 'ask':
    case 'note':
      return clean(b.text) ? null : 'empty-text';
    case 'fact':
      return !clean(b.text) ? 'empty-text' : checkEvidence(c, b.evidence);
    case 'finding': {
      if (!isBlock(b.block)) return 'bad-block';
      if (!(CONFIDENCES as readonly string[]).includes(b.confidence)) return 'bad-value';
      const bad = checkEvidence(c, b.evidence);
      if (bad) return bad;
      return b.unverified.map(clean).filter(Boolean).length > 0 ? null : 'no-unverified';
    }
    case 'status':
      return null;
  }
}

/** Free text trimmed and bounded, so one entry cannot become the whole case. */
function tidy(b: EntryBody): EntryBody {
  switch (b.kind) {
    case 'mandate':
      return { ...b, words: clean(b.words), subject: b.subject?.trim() || null };
    case 'ask':
    case 'note':
    case 'answer':
      return { ...b, text: clean(b.text) };
    case 'fact':
      return { ...b, text: clean(b.text), evidence: [...new Set(b.evidence)] };
    case 'finding':
      return { ...b, text: clean(b.text), evidence: [...new Set(b.evidence)], unverified: b.unverified.map(clean).filter(Boolean) };
    case 'sighting':
      return { ...b, item: b.item.trim(), said: b.said ? clean(b.said) : null, conditions: [...new Set(b.conditions)] };
    case 'measure':
      return { ...b, point: b.point.trim(), said: b.said ? clean(b.said) : null, conditions: [...new Set(b.conditions)] };
    default:
      return b;
  }
}

/**
 * The ONE way an entry enters a case. Returns the case with the entry added - the given case is
 * not touched - or why it was refused. A closed case takes nothing but a status that reopens it.
 */
export function append(c: Case, body: EntryBody, by: Actor, at: number): Appended {
  if (isClosed(c) && !(body.kind === 'status' && body.status === 'open')) return { ok: false, reason: 'closed' };
  const bad = refusalFor(c, body);
  if (bad) return { ok: false, reason: bad };
  const entry = { id: nextId(c), at, by, ...tidy(body) } as Entry;
  return { ok: true, case: { ...c, entries: [...c.entries, entry] }, entry };
}

/**
 * A case as an assistant is given it: every entry, with a probe's bulky parts (a watch's untouched
 * bytes, the first and last port values) left out. Nothing in a case is a VIN or a chip byte, so
 * this is about size, not secrecy.
 */
export function briefOf(c: Case) {
  return {
    id: c.id,
    practice: c.practice,
    variant: c.variant,
    closed: isClosed(c),
    mandate: mandateOf(c),
    plan: planOf(c),
    entries: c.entries.map((e) => (e.kind === 'probe' ? { ...e, probe: briefProbe(e.probe) } : e)),
  };
}

export function briefProbe(p: ProbeRecord) {
  if (!p.ok || p.kind !== 'watch') return p;
  const s = p.summary;
  return {
    id: p.id,
    at: p.at,
    kind: p.kind,
    ok: true as const,
    plan: p.plan,
    summary: {
      ended: s.ended,
      rounds: s.rounds,
      durationMs: s.durationMs,
      inputs: s.inputs && { samples: s.inputs.samples, changed: s.inputs.changed },
      analog: s.analog && { samples: s.analog.samples, moved: s.analog.bytes.filter((b) => b.changes > 0) },
      quiet: s.quiet,
      identChanged: s.identChanged,
    },
  };
}
