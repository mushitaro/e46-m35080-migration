/**
 * The glue between the assistant's tools (tools.ts) and the screen: `Bench`, filled in with the
 * functions the buttons call.
 *
 * Nothing here reaches the cluster on its own. A read is the hook's `run` or `readAnalog`; a drive
 * is the hook's `hold` or `cycle`; a stop is the hook's `stop`. So a tool can do what a button can
 * and nothing else, and every byte still goes through `KombiLink.send` and `mayRun`.
 *
 * `now()` gives the hooks as the page last rendered them. What a call has just changed is read
 * through the hooks' `peek()` - the session and the case as of this instant - because a tool's
 * answer is written between renders.
 *
 * WHAT NEVER GOES IN AN ANSWER. `read` returns the cluster's identity (part number and indexes),
 * the fault memory as raw bytes, the input ports and the analogue bytes. It never returns the VIN,
 * the odometer or the EEPROM: `compare` reads the first two - the screen shows them, as when the
 * button is pressed - and answers EQUAL or DIFFERENT. `secrets()` lists every VIN this tab knows,
 * for `scrub` to take out of whatever a person typed into a note.
 */

import { readVins } from '@/lib/domain/vin';
import type { UseCases } from '@/lib/hooks/useCases';
import type { UseKombiLink } from '@/lib/hooks/useKombiLink';
import { compareReads, type FieldCheck } from '@/lib/kombi/checks';
import { briefProbe } from '@/lib/diagnosis/case';
import type { Bench, BenchStatus, ReadKind } from './tools';

export type BenchSources = {
  mode: 'chip' | 'test';
  /** The tab on screen. */
  step: string;
  kombi: UseKombiLink;
  cases: UseCases;
  /** PRACTICE's box, for a case opened before CONNECT. */
  practiceIntent: boolean;
  /** Chip images this tab holds beside the session's reference (the chip read in CHIP mode). */
  images: readonly (Uint8Array | null)[];
  /** Shows a tab of TEST. False when the screen may not leave where it is (a chip write). */
  show(tab: 'bench' | 'checks' | 'case'): boolean;
};

export type Verdict = 'EQUAL' | 'DIFFERENT' | 'NOT-COMPARED';

/** One comparison as one word. The values it compared stay where they are. */
export function verdictOf(check: FieldCheck | null | undefined): Verdict {
  return check?.result === 'equal' ? 'EQUAL' : check?.result === 'different' ? 'DIFFERENT' : 'NOT-COMPARED';
}

/** Every VIN in an image, as text. */
function vinsIn(image: Uint8Array | null): string[] {
  if (!image) return [];
  try {
    const v = readVins(image);
    return [v.coded?.text, v.ascii?.text].filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

const BUSY = { busy: true, why: 'Something else holds the line. Read migration_status, or stop it with migration_stop.' } as const;

export function benchOf(now: () => BenchSources): Bench {
  const status = (): BenchStatus => {
    const { mode, step, kombi } = now();
    const at = kombi.peek();
    const open = at.open && kombi.phase !== 'disconnected';
    return {
      mode,
      tab: step,
      link: kombi.phase,
      practice: kombi.practice,
      sessionOpen: open,
      variant: at.session?.variant ?? null,
      // The link's own flag is what the gate asks; this is the session's copy of it, set together.
      benchConfirmed: open && at.session?.benchConfirmed === true,
      busy: at.running ?? (kombi.phase === 'connecting' || kombi.phase === 'stopping' ? kombi.phase : null),
      driving: kombi.driving,
      watching: kombi.watching,
    };
  };

  /** A check, run as its button runs it, and how it ended - or `null` when the line was held. */
  const check = async (id: 'faults' | 'inputs' | 'vin' | 'odometer') => {
    const { kombi } = now();
    if (kombi.peek().running) return null;
    await kombi.run(id);
    return kombi.peek().runs[id] ?? null;
  };

  const read = async (kind: ReadKind): Promise<unknown> => {
    const { kombi } = now();
    switch (kind) {
      case 'ident': {
        // Read at CONNECT; nothing is sent for this.
        const s = kombi.peek().session;
        if (!s) return { ident: null };
        return { variant: s.variant, ident: s.ident === null ? null : s.ident.ok ? s.ident.value : { unreadable: s.ident.reason } };
      }
      case 'faults': {
        const run = await check('faults');
        return run === null ? BUSY : { run, faults: kombi.peek().session?.faults ?? null, note: 'Raw bytes. The layout of the fault memory has not been measured.' };
      }
      case 'inputs': {
        const run = await check('inputs');
        return run === null ? BUSY : { run, inputs: kombi.peek().session?.inputs ?? null };
      }
      case 'analog': {
        const probe = await kombi.readAnalog();
        return probe === null ? BUSY : { probe: briefProbe(probe), note: 'Bytes by position (A0, A1, ...). What each one is has not been measured.' };
      }
      case 'compare': {
        if (!kombi.peek().session?.reference) return { compared: null, why: 'There is no chip image to hold the reads against. A person opens one in CHECKS, or reads the chip in CHIP mode.' };
        const vin = await check('vin');
        if (vin === null) return BUSY;
        const odometer = await check('odometer');
        if (odometer === null) return BUSY;
        const s = kombi.peek().session;
        if (!s?.reference) return { compared: null, why: 'The session ended.' };
        const c = compareReads(s, s.reference);
        // The words only: neither value, from the cluster or from the chip, is in the answer. The
        // chip holds the VIN in two fields and which one the cluster reports is not settled
        // (lib/kombi/checks.ts `compareVin`), so each is answered for, and neither is preferred.
        return {
          compared: {
            vin: {
              coded: verdictOf(c.vin?.find((f) => f.field === 'vin-coded')),
              ascii: verdictOf(c.vin?.find((f) => f.field === 'vin-ascii')),
            },
            odometer: verdictOf(c.odometer),
          },
          note: 'The chip image holds the VIN in two fields (coded, ascii). Which one the cluster reports has not been settled; EQUAL to either is a match with that field.',
          against: s.reference.source,
          run: { vin, odometer },
        };
      }
      default: {
        const unreachable: never = kind;
        return unreachable;
      }
    }
  };

  return {
    status,
    secrets: () => {
      const { kombi, images } = now();
      const s = kombi.peek().session;
      const read = s?.vin?.ok ? [s.vin.value] : [];
      return [...new Set([...read, ...vinsIn(s?.reference?.image ?? null), ...images.flatMap(vinsIn)])];
    },
    read,
    watch: (want, by) => now().kombi.watch(want, by),
    hold: (target, durationMs, by) => now().kombi.hold(target, durationMs, by),
    cycle: (gauge, times, by) => now().kombi.cycle(gauge, times, by),
    stop: async () => {
      const { kombi } = now();
      // What is being driven or watched ends with the session; ending those first lets a hold put
      // its lamps out on its own way as well.
      kombi.endWatch();
      kombi.endDrive();
      await kombi.stop();
    },
    show: (tab) => now().show(tab),
    cases: {
      list: () => {
        const { cases } = now();
        const current = cases.peek();
        // The list is the last render's; the case in hand is this instant's.
        return current ? [current, ...cases.list.filter((c) => c.id !== current.id)] : cases.list;
      },
      current: () => now().cases.peek(),
      open: (m, by) => {
        const { cases, kombi, practiceIntent } = now();
        const at = kombi.peek();
        const live = at.open && kombi.phase !== 'disconnected';
        return cases.open(m, { practice: live ? kombi.practice : practiceIntent, variant: at.session?.variant ?? null }, by);
      },
      add: (body, by) => now().cases.add(body, by),
      addProbe: (probe, conditions, by) => now().cases.addProbe(probe, conditions, by),
    },
  };
}
