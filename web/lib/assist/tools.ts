/**
 * The assistant's tools: the ONE table of what an owner's AI may ask this tab to do, and the one
 * function that answers. (Stage 2 of docs/DIAGNOSIS.md. Nothing calls this yet: the link to the
 * Matrix connector is not built, and until it is no tool can be reached from outside the tab.)
 *
 * The rules are enforced HERE, in the tab, not left to the model's manners:
 *
 *   - A tool is offered only to a grant that holds its scope. A read-only grant never sees a
 *     control tool, and calling one by name is refused.
 *   - `migration_drive` needs the owner's own words (`owner_said`), an open session, and ON THE
 *     BENCH confirmed - by a person, on the screen. There is no tool that confirms it. Past these
 *     the drive goes where the screen's button goes: the hook, the link, and `mayRun`.
 *   - `migration_stop` is refused to nobody. Any grant has it.
 *   - No tool writes the chip, permits a cable, confirms ON THE BENCH, or saves a file. Those are
 *     not refused here - they do not exist here.
 *   - The VIN is never in an answer. No tool reads it out, the comparison says only EQUAL or
 *     DIFFERENT, and every answer is passed through `scrub` with the values this tab knows.
 *
 * A tool does what the screen does and nothing else: `Bench` below is the screen's own functions
 * (useKombiLink, useCases), so a tool cannot reach the cluster by a road the buttons do not have.
 */

import { assess } from '@/lib/diagnosis/assess';
import { CONFIDENCES, SYMPTOMS, WHERES, briefOf, briefProbe, isBlock, mandateOf, type Appended, type Case, type EntryBody } from '@/lib/diagnosis/case';
import { STEPS, nextStep, stepStates } from '@/lib/diagnosis/playbooks';
import type { OpenCase } from '@/lib/hooks/useCases';
import { HOLD_MAX_MS, CYCLE_MAX, type HoldTarget } from '@/lib/kombi/hold';
import { APPEARANCES, CONDITIONS, UNITS, type Condition, type SubjectKind } from '@/lib/kombi/observe';
import type { Actor, Driving, ProbeRecord, Watching } from '@/lib/kombi/probe';
import { GAUGE_IDS, type GaugeId, type KombiVariant } from '@/lib/kombi/protocol';
import { WATCH_MAX_MS, WATCH_MIN_INTERVAL_MS, type WatchPlan } from '@/lib/kombi/watch';

export type Scope = 'read' | 'control';

/** What the tab is, as a tool may know it. No VIN, no chip bytes. */
export type BenchStatus = {
  mode: 'chip' | 'test';
  tab: string;
  link: string;
  practice: boolean;
  sessionOpen: boolean;
  variant: KombiVariant | null;
  benchConfirmed: boolean;
  busy: string | null;
  driving: Driving | null;
  watching: Watching | null;
};

/** One read's result, already without anything that names the car. */
export type ReadKind = 'ident' | 'faults' | 'inputs' | 'analog' | 'compare';

/** The screen's own functions. The glue that fills this in reads the hooks' latest values. */
export type Bench = {
  status(): BenchStatus;
  /** Values that must never leave the tab (the VIN fields it has read or opened). */
  secrets(): string[];
  read(kind: ReadKind): Promise<unknown>;
  watch(want: Partial<WatchPlan>, by: Actor): Promise<ProbeRecord | null>;
  hold(target: HoldTarget, durationMs: number | undefined, by: Actor): Promise<ProbeRecord | null>;
  cycle(gauge: GaugeId, times: number, by: Actor): Promise<ProbeRecord | null>;
  /** Ends whatever is being driven or watched, and the session: lamps off, needles back, 9F. */
  stop(): Promise<void> | void;
  /** Shows a tab of TEST. False when the screen did not move: CHIP mode, or a chip operation. */
  show(tab: 'bench' | 'checks' | 'case'): boolean;
  cases: {
    list(): Case[];
    current(): Case | null;
    open(m: OpenCase, by: Actor): Appended;
    add(body: EntryBody, by: Actor): Appended;
    addProbe(probe: ProbeRecord, conditions: Condition[], by: Actor): Appended;
  };
};

export type Refused =
  | 'unknown-tool'
  | 'scope'
  | 'bad-input'
  | 'no-word'
  | 'no-session'
  | 'not-shown'
  | 'bench-not-confirmed'
  | 'busy'
  | 'no-case'
  | 'case-refused';

export type Answer = { ok: true; [key: string]: unknown } | { ok: false; refused: Refused; why: string };

type Args = Record<string, unknown>;
type Tool = {
  name: string;
  scope: Scope;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run(args: Args, bench: Bench): Promise<Answer> | Answer;
};

const refuse = (refused: Refused, why: string): Answer => ({ ok: false, refused, why });
const str = (v: unknown, max = 400): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const oneOf = <T extends string>(v: unknown, of: readonly T[]): T | null => (typeof v === 'string' && (of as readonly string[]).includes(v) ? (v as T) : null);
const conditionsOf = (v: unknown): Condition[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.every((x) => oneOf(x, CONDITIONS)) ? (v as Condition[]) : null;
const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null);

const SUBJECTS: readonly SubjectKind[] = ['lamp', 'needle', 'backlight', 'display', 'sound', 'whole'];
const WORD = { type: 'string', description: "The owner's own words asking for or saying this, as they said them." };
const CONDITION_LIST = { type: 'array', items: { enum: CONDITIONS }, description: 'What the person was doing to the board at the time.' };

/** A refused entry, as the case's own rule named it. */
const fromCase = (r: Appended, extra: Record<string, unknown> = {}): Answer =>
  r.ok ? { ok: true, entry: r.entry.id, ...extra } : refuse(r.reason === 'closed' ? 'no-case' : 'case-refused', r.reason);

const probeAnswer = (bench: Bench, probe: ProbeRecord | null, conditions: Condition[] = []): Answer => {
  if (!probe) return refuse('busy', 'Something else holds the line. Read migration_status, or stop it with migration_stop.');
  const kept = bench.cases.current() ? bench.cases.addProbe(probe, conditions, 'chat') : null;
  return { ok: true, probe: briefProbe(probe), entry: kept?.ok ? kept.entry.id : null };
};

/**
 * What can and cannot be done here, for an assistant that asks before it tries: the answer of
 * migration_capabilities. It goes in the tab's hello too, so the relay can give it while the tab
 * sleeps. Limits are the code's own numbers, not a copy of them.
 */
export const CAPABILITIES = {
  app: 'E46 M35080 /// MIGRATION',
  mode: 'TEST',
  where: 'An instrument cluster out of the car, on a bench supply, on a K+DCAN cable. Not a cluster in a car.',
  reads: ['ident', 'faults', 'inputs', 'analog', 'compare'],
  watch: { maxSeconds: WATCH_MAX_MS / 1000, minIntervalMs: WATCH_MIN_INTERVAL_MS },
  drives: {
    hold: { target: 'a lamp (B<byte>.b<bit>) or all-lamps', maxSeconds: HOLD_MAX_MS / 1000 },
    cycle: { target: GAUGE_IDS, maxSweeps: CYCLE_MAX },
    needs: ['an open session', 'ON THE BENCH confirmed by a person on the screen', "the owner's words (owner_said)"],
  },
  stop: 'migration_stop: never refused, in every grant.',
  onlyAPersonOnTheScreen: ['connecting, and choosing or permitting a cable', 'confirming ON THE BENCH', 'writing the chip', 'saving a file'],
  neverInAnAnswer: ['the VIN', 'the odometer', 'the contents of the EEPROM'],
  notMeasuredYet: [
    'what each analogue byte is (shown by position: A0, A1, ...)',
    'the analogue read on KOMBIR40 (not sent to that variant)',
    'the layout of the fault memory (raw bytes)',
    'a map of the board: there is none, so no part, position or voltage',
  ],
} as const;

export const TOOLS: readonly Tool[] = [
  {
    name: 'migration_status',
    scope: 'read',
    description: 'What the tab is doing now: mode, cable, the cluster variant, whether ON THE BENCH is confirmed, what is being driven or watched, and the open case.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, bench) => {
      const c = bench.cases.current();
      return { ok: true, ...bench.status(), case: c ? { id: c.id, next: nextStep(c) } : null };
    },
  },
  {
    name: 'migration_capabilities',
    scope: 'read',
    description: 'What these tools can and cannot do, with their limits, what only a person does on the screen, and what has not been measured yet.',
    inputSchema: { type: 'object', properties: {} },
    run: () => ({ ok: true, ...CAPABILITIES }),
  },
  {
    name: 'migration_read',
    scope: 'read',
    description:
      'Read the cluster once: ident, faults (raw bytes), inputs, analog (bytes by position; their meaning is unmeasured), or compare (whether the VIN and odometer the cluster reports equal the chip image: EQUAL or DIFFERENT only). The VIN is never returned.',
    inputSchema: { type: 'object', properties: { what: { enum: ['ident', 'faults', 'inputs', 'analog', 'compare'] } }, required: ['what'] },
    run: async (a, bench) => {
      const what = oneOf(a.what, ['ident', 'faults', 'inputs', 'analog', 'compare'] as const);
      if (!what) return refuse('bad-input', 'what: ident | faults | inputs | analog | compare');
      if (!bench.status().sessionOpen) return refuse('no-session', 'No session is open. A person presses CONNECT on the screen.');
      return { ok: true, what, result: await bench.read(what) };
    },
  },
  {
    name: 'migration_watch',
    scope: 'read',
    description: `Read the inputs and the analogue block over and over (at most ${WATCH_MAX_MS / 1000} s) and return the tally: which bits changed, each analogue byte's range, rounds with no answer. Sends reads only. Pass conditions when the person is tapping or flexing meanwhile.`,
    inputSchema: {
      type: 'object',
      properties: { seconds: { type: 'number' }, interval_ms: { type: 'number', minimum: WATCH_MIN_INTERVAL_MS }, conditions: CONDITION_LIST },
    },
    run: async (a, bench) => {
      const conditions = conditionsOf(a.conditions);
      if (!conditions) return refuse('bad-input', `conditions: ${CONDITIONS.join(' | ')}`);
      if (!bench.status().sessionOpen) return refuse('no-session', 'No session is open. A person presses CONNECT on the screen.');
      const want: Partial<WatchPlan> = {};
      if (typeof a.seconds === 'number') want.durationMs = a.seconds * 1000;
      if (typeof a.interval_ms === 'number') want.intervalMs = a.interval_ms;
      return probeAnswer(bench, await bench.watch(want, 'chat'), conditions);
    },
  },
  {
    name: 'migration_case',
    scope: 'read',
    description: 'The cases on this device, or one in full: its plan, every entry, and what the evidence points at so far (suggestions, each with what was not checked).',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Omit for the open case; "list" for all.' } } },
    run: (a, bench) => {
      if (a.id === 'list') {
        return { ok: true, cases: bench.cases.list().map((c) => ({ id: c.id, practice: c.practice, mandate: mandateOf(c), entries: c.entries.length })) };
      }
      const c = typeof a.id === 'string' ? (bench.cases.list().find((x) => x.id === a.id) ?? null) : bench.cases.current();
      if (!c) return refuse('no-case', 'No case is open. Open one with migration_case_open, or ask for id "list".');
      return { ok: true, case: briefOf(c), steps: stepStates(c), next: nextStep(c), suggestions: assess(c) };
    },
  },
  {
    name: 'migration_stop',
    scope: 'read',
    description: 'Stop: lamps off, needles back, the session ended. Never refused. Use it the moment anyone asks.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, bench) => {
      await bench.stop();
      return { ok: true, stopped: true };
    },
  },
  {
    name: 'migration_case_open',
    scope: 'control',
    description: "Open a case from the owner's description of the symptom. It becomes the case in hand, with the playbook's plan.",
    inputSchema: {
      type: 'object',
      properties: {
        symptom: { enum: SYMPTOMS },
        where: { enum: WHERES },
        words: { type: 'string', description: "The symptom in the owner's own words." },
        subject: { type: 'string', description: 'Which lamp (B2.b5) or needle (rpm), when known.' },
      },
      required: ['symptom', 'words'],
    },
    run: (a, bench) => {
      const symptom = oneOf(a.symptom, SYMPTOMS);
      const words = str(a.words, 200);
      if (!symptom || !words) return refuse('bad-input', `symptom: ${SYMPTOMS.join(' | ')}; words: the owner's own`);
      const r = bench.cases.open({ symptom, where: oneOf(a.where, WHERES) ?? 'unknown', words, subject: str(a.subject, 20) }, 'chat');
      return fromCase(r, { case: bench.cases.current()?.id ?? null });
    },
  },
  {
    name: 'migration_plan',
    scope: 'control',
    description: `Replace the plan of the open case. Steps: ${STEPS.join(', ')}.`,
    inputSchema: { type: 'object', properties: { steps: { type: 'array', items: { enum: STEPS } } }, required: ['steps'] },
    run: (a, bench) => {
      const steps = strings(a.steps);
      if (!steps || steps.length === 0 || !steps.every((s) => oneOf(s, STEPS))) return refuse('bad-input', `steps: ${STEPS.join(' | ')}`);
      return fromCase(bench.cases.add({ kind: 'plan', steps }, 'chat'));
    },
  },
  {
    name: 'migration_mark',
    scope: 'control',
    description: 'Mark a step of the plan done or skipped.',
    inputSchema: { type: 'object', properties: { step: { enum: STEPS }, state: { enum: ['done', 'skipped'] } }, required: ['step', 'state'] },
    run: (a, bench) => {
      const step = oneOf(a.step, STEPS);
      const state = oneOf(a.state, ['done', 'skipped'] as const);
      if (!step || !state) return refuse('bad-input', 'step: a step of the plan; state: done | skipped');
      return fromCase(bench.cases.add({ kind: 'step', step, state }, 'chat'));
    },
  },
  {
    name: 'migration_note',
    scope: 'control',
    description: 'Add a note to the open case, or a fact resting on named entries (evidence: entry ids such as e5).',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } }, required: ['text'] },
    run: (a, bench) => {
      const text = str(a.text);
      if (!text) return refuse('bad-input', 'text: up to 400 characters');
      const evidence = a.evidence === undefined ? null : strings(a.evidence);
      return fromCase(bench.cases.add(evidence?.length ? { kind: 'fact', text, evidence } : { kind: 'note', text }, 'chat'));
    },
  },
  {
    name: 'migration_observe',
    scope: 'control',
    description: 'Record what the person SAID they saw - never what you expect. item: a lamp key (B2.b5), all-lamps, a needle, backlight, display, gong, cluster.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string' },
        subject: { enum: SUBJECTS },
        appearance: { enum: APPEARANCES },
        conditions: CONDITION_LIST,
        during: { type: 'string', description: 'The entry id of the hold or cycle it was seen during.' },
        owner_said: WORD,
      },
      required: ['item', 'subject', 'appearance', 'owner_said'],
    },
    run: (a, bench) => {
      const said = str(a.owner_said);
      if (!said) return refuse('no-word', "owner_said: the person's own words. What nobody said is not recorded.");
      const item = str(a.item, 20);
      const subject = oneOf(a.subject, SUBJECTS);
      const appearance = oneOf(a.appearance, APPEARANCES);
      const conditions = conditionsOf(a.conditions);
      if (!item || !subject || !appearance || !conditions) return refuse('bad-input', `appearance: ${APPEARANCES.join(' | ')}`);
      return fromCase(bench.cases.add({ kind: 'sighting', item, subject, appearance, conditions, during: str(a.during, 12), said }, 'chat'));
    },
  },
  {
    name: 'migration_measure',
    scope: 'control',
    description: 'Record a value the person read off a meter.',
    inputSchema: {
      type: 'object',
      properties: { point: { type: 'string' }, value: { type: 'number' }, unit: { enum: UNITS }, conditions: CONDITION_LIST, owner_said: WORD },
      required: ['point', 'value', 'unit', 'owner_said'],
    },
    run: (a, bench) => {
      const said = str(a.owner_said);
      if (!said) return refuse('no-word', "owner_said: the person's own words. What nobody said is not recorded.");
      const point = str(a.point, 40);
      const unit = oneOf(a.unit, UNITS);
      const conditions = conditionsOf(a.conditions);
      if (!point || !unit || !conditions || typeof a.value !== 'number' || !Number.isFinite(a.value)) return refuse('bad-input', `unit: ${UNITS.join(' | ')}`);
      return fromCase(bench.cases.add({ kind: 'measure', point, value: a.value, unit, conditions, said }, 'chat'));
    },
  },
  {
    name: 'migration_finding',
    scope: 'control',
    description:
      'Record a finding: a block, how sure, why, the entries it rests on, and what was NOT checked (at least one). block: car-side, bench-wiring, connector, supply, mcu, eeprom, backlight, lcd, sounder, lamp:<B2.b5>, needle:<id>.',
    inputSchema: {
      type: 'object',
      properties: {
        block: { type: 'string' },
        confidence: { enum: CONFIDENCES },
        text: { type: 'string' },
        evidence: { type: 'array', items: { type: 'string' } },
        unverified: { type: 'array', items: { type: 'string' } },
      },
      required: ['block', 'confidence', 'text', 'evidence', 'unverified'],
    },
    run: (a, bench) => {
      const block = typeof a.block === 'string' && isBlock(a.block) ? a.block : null;
      const confidence = oneOf(a.confidence, CONFIDENCES);
      const text = str(a.text);
      const evidence = strings(a.evidence);
      const unverified = strings(a.unverified);
      if (!block || !confidence || !text || !evidence || !unverified) return refuse('bad-input', 'block, confidence, text, evidence[], unverified[]');
      return fromCase(bench.cases.add({ kind: 'finding', block, confidence, text, evidence, unverified }, 'chat'));
    },
  },
  {
    name: 'migration_drive',
    scope: 'control',
    description: `Move the cluster, on the owner's word: hold a lamp (B2.b5) or all-lamps lit (at most ${HOLD_MAX_MS / 1000} s), or cycle a needle (at most ${CYCLE_MAX} sweeps). Read back what you will do and wait for their yes first. Refused until a person has confirmed ON THE BENCH on the screen.`,
    inputSchema: {
      type: 'object',
      properties: {
        what: { enum: ['hold', 'cycle'] },
        target: { type: 'string', description: 'hold: B2.b5 or all-lamps. cycle: a needle id.' },
        seconds: { type: 'number' },
        times: { type: 'number' },
        owner_said: WORD,
      },
      required: ['what', 'target', 'owner_said'],
    },
    run: async (a, bench) => {
      const said = str(a.owner_said);
      if (!said) return refuse('no-word', "owner_said: the owner's own words agreeing to this drive. Read it back and wait for their yes.");
      const s = bench.status();
      if (!s.sessionOpen) return refuse('no-session', 'No session is open. A person presses CONNECT on the screen.');
      if (!s.benchConfirmed) return refuse('bench-not-confirmed', 'ON THE BENCH is not confirmed. A person ticks it on the screen (CHECKS); there is no tool for it.');
      const what = oneOf(a.what, ['hold', 'cycle'] as const);
      const target = str(a.target, 20);
      if (!what || !target) return refuse('bad-input', 'what: hold | cycle; target: B2.b5 | all-lamps | a needle');
      /* The owner's word goes in the record before the drive it allowed. */
      if (bench.cases.current()) bench.cases.add({ kind: 'note', text: `${what} ${target}: "${said}"` }, 'chat');
      if (what === 'cycle') {
        const gauge = oneOf(target, GAUGE_IDS);
        if (!gauge) return refuse('bad-input', `target: ${GAUGE_IDS.join(' | ')}`);
        return probeAnswer(bench, await bench.cycle(gauge, typeof a.times === 'number' ? a.times : 1, 'chat'));
      }
      const lamp = /^B(\d+)\.b([0-7])$/.exec(target);
      if (!lamp && target !== 'all-lamps') return refuse('bad-input', 'target: B2.b5 | all-lamps');
      const hold: HoldTarget = lamp ? { kind: 'lamp', byte: Number(lamp[1]), bit: Number(lamp[2]) } : { kind: 'all-lamps' };
      return probeAnswer(bench, await bench.hold(hold, typeof a.seconds === 'number' ? a.seconds * 1000 : undefined, 'chat'));
    },
  },
  {
    name: 'migration_display',
    scope: 'control',
    description: 'Show a tab of TEST on the screen: bench, checks or case.',
    inputSchema: { type: 'object', properties: { tab: { enum: ['bench', 'checks', 'case'] } }, required: ['tab'] },
    run: (a, bench) => {
      const tab = oneOf(a.tab, ['bench', 'checks', 'case'] as const);
      if (!tab) return refuse('bad-input', 'tab: bench | checks | case');
      // MODE is a person's: the screen is not moved out of CHIP, or from under a chip operation.
      if (!bench.show(tab)) return refuse('not-shown', 'The screen did not change. These tabs are in TEST mode; a person switches MODE on the screen, and not while the chip is being read or written.');
      return { ok: true, tab };
    },
  },
];

/** The tools a grant is told about: a read-only grant never sees a control tool. */
export function toolsFor(granted: readonly Scope[]): { name: string; scope: Scope; description: string; inputSchema: Tool['inputSchema'] }[] {
  return TOOLS.filter((t) => granted.includes(t.scope)).map(({ name, scope, description, inputSchema }) => ({ name, scope, description, inputSchema }));
}

/**
 * Removes values that must not leave the tab from an answer, wherever they sit in it. No tool
 * puts one there; this is the second lock, for the text a person typed into a note and for
 * whatever a later tool forgets.
 */
export function scrub<T>(value: T, secrets: readonly string[]): T {
  const hide = secrets.filter((s) => s.length >= 5);
  if (hide.length === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return hide.reduce((out, s) => out.split(s).join('[VIN]'), v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object' && !(v instanceof Uint8Array)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** Answers one tool call. Every call from outside the tab comes through here. */
export async function callTool(name: string, args: unknown, bench: Bench, granted: readonly Scope[]): Promise<Answer> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return refuse('unknown-tool', `No tool named ${name}.`);
  if (!granted.includes(tool.scope)) return refuse('scope', `${name} needs the ${tool.scope} scope, which this connection was not given.`);
  const input: Args = args && typeof args === 'object' && !Array.isArray(args) ? (args as Args) : {};
  return scrub(await tool.run(input, bench), bench.secrets());
}
