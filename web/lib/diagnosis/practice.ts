/**
 * PRACTICE: what a person would have seen, as the answer they would give.
 *
 * A simulated cluster's faults show in two places - in what it answers, and in what a person at the
 * bench would see (simulatedKombi.ts, `looks()`). The second is never on the wire, so PRACTICE has
 * to say it: the screen shows "you would see: FLICKER" beside the buttons, and the reader presses
 * the one it names, exactly as they would answer a real lamp. This file turns the one into the
 * other, and the scenario tests use it to walk a case to its finding without a person.
 *
 * It has no place on a real bench: with a real cluster there is no `looks()`, and these return null.
 */

import type { Appearance } from '@/lib/kombi/observe';
import { gaugesFor, lampBits, type GaugeId, type KombiVariant } from '@/lib/kombi/protocol';
import type { Looks, SimulatedFault } from '@/lib/kombi/simulatedKombi';

/**
 * How a held lamp (`B2.b5`) looks, or - for `all-lamps` - how they look TOGETHER: the question the
 * all-lamps step asks is "do they all do it", so one lamp flickering among steady ones is `steady`
 * here, and that lamp's own answer is the one given when it was held alone. Null when nothing is lit.
 */
export function lampLook(looks: Looks | null, item: string): Appearance | null {
  if (!looks) return null;
  if (item === 'all-lamps') {
    const all = Object.values(looks.lamps);
    if (all.length === 0) return null;
    return all.every((l) => l === 'flicker') ? 'flicker' : 'steady';
  }
  return looks.lamps[item] ?? null;
}

/** How a needle looked over the sweep it was just given: `stuck` if it stopped short on the way. */
export function needleLook(looks: Looks | null, gauge: GaugeId): Appearance | null {
  const n = looks?.needles[gauge];
  if (!n) return null;
  if (n.fellShort || n.shown < n.commanded) return 'stuck';
  return n.unsteady ? 'flicker' : 'steady';
}

/** What PRACTICE's simulated cluster can have wrong with it, as the screen offers it. */
export const PRACTICE_FAULTS = ['none', 'supply', 'lamp', 'needle', 'resets'] as const;
export type PracticeFault = (typeof PRACTICE_FAULTS)[number];

/** Where a needle with a faulty movement stops on its way up, in degrees. */
const NEEDLE_STOPS_AT = 40;

/**
 * The choice as the simulator takes it. The one faulty lamp is the variant's first lamp bit and the
 * one faulty needle is its first gauge: PRACTICE needs A lamp and A needle to be wrong, and which
 * one is found by doing the steps, not by being told here.
 */
export function practiceFault(choice: PracticeFault, variant: KombiVariant): SimulatedFault | null {
  switch (choice) {
    case 'none':
      return null;
    case 'supply':
      return { kind: 'supply' };
    case 'lamp': {
      const first = lampBits(variant)[0];
      return first ? { kind: 'lamp', ...first } : null;
    }
    case 'needle':
      return { kind: 'needle', gauge: gaugesFor(variant)[0].id, at: NEEDLE_STOPS_AT };
    case 'resets':
      return { kind: 'resets' };
  }
}
