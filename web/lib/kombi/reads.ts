/**
 * Telegrams that read the cluster, and the two that manage the session. Nothing here changes what
 * the cluster shows; actuations.ts holds the ones that do.
 *
 * A builder only encodes. Whether a telegram may be sent is runGate.ts's question alone, asked of
 * the bytes a builder produced - so a builder handed a bad argument builds the bad telegram and the
 * gate refuses it, rather than two places each holding half of the rule.
 *
 * The bytes come from the telegram part (packages/ds2-next). Where it has no name for a request - the
 * user-information field, the digital inputs - its `body` takes the bytes from protocol.ts.
 */

import { body } from '@tsunagi/ds2-next/ds2/framing.ts';
import { request as ask } from '@tsunagi/ds2-next/ds2/requests.ts';
import {
  AIF_ODOMETER,
  AIF_VIN,
  ANALOG_BLOCK,
  FAULTS_ALL,
  INPUT_PORTS,
  INPUT_PORTS_46,
  INPUT_PORTS_46R,
  KombiControl,
  SEGMENT_EEPROM,
  type KombiRequest,
  type KombiVariant,
} from './protocol';

function built(content: Uint8Array): KombiRequest {
  return { control: content[0]!, payload: content.slice(1) };
}

/** Part number, hardware and software numbers, and the diagnosis index the variant comes from. */
export function readIdent(): KombiRequest {
  return built(ask.identity());
}

/** The seven-character VIN the cluster holds. */
export function readVin(): KombiRequest {
  return built(body(KombiControl.READ_AIF, AIF_VIN));
}

/** The total distance the cluster counts. */
export function readOdometer(): KombiRequest {
  return built(body(KombiControl.READ_AIF, AIF_ODOMETER));
}

export function readFaults(): KombiRequest {
  return built(ask.faults(FAULTS_ALL));
}

/**
 * The digital inputs: ignition terminals, buttons, switches. One telegram on a KOMBI46 (ports 0-6
 * together), one per port on a KOMBI46R.
 */
export function readInputs(variant: KombiVariant): KombiRequest[] {
  // A KOMBIR40 reads its ports as a KOMBI46 does.
  if (variant !== 'KOMBI46R') return [built(body(KombiControl.READ_INPUTS, INPUT_PORTS, ...INPUT_PORTS_46))];
  return INPUT_PORTS_46R.map((port) => built(body(KombiControl.READ_INPUTS, INPUT_PORTS, port, 0x00)));
}

/**
 * The analogue block: what the cluster's own converter measured. One telegram, no argument. Which
 * byte of the reply is which channel is not committed (decode.ts shows the bytes); a KOMBIR40 has
 * no such telegram on its list, and the gate refuses it there.
 */
export function readAnalog(): KombiRequest {
  return built(ask.liveBlock(ANALOG_BLOCK));
}

/**
 * `count` words of the cluster's EEPROM from word `word`. The two variants address it differently:
 * a KOMBI46 takes one address byte (words 00-FF), a KOMBI46R two (words 000-3FF).
 */
export function readEeprom(variant: KombiVariant, word: number, count: number): KombiRequest {
  if (!Number.isInteger(word) || word < 0 || word > 0xffff) throw new RangeError(`word address ${word}`);
  if (!Number.isInteger(count) || count < 0 || count > 0xff) throw new RangeError(`word count ${count}`);
  // A KOMBIR40 addresses it as a KOMBI46 does: one byte, words 00-FF.
  return built(ask.memory(SEGMENT_EEPROM, variant !== 'KOMBI46R' ? word & 0xff : word, count));
}

/* --------------------------------- session -------------------------------- */

/** Tester present: keeps the diagnostic session, and with it every output this tool is holding. */
export function keepAlive(): KombiRequest {
  return built(ask.keepDiagnosis());
}

/** Ends the session. The cluster takes its needles and lamps back and shows its own inputs again. */
export function endSession(): KombiRequest {
  return built(ask.endDiagnosis());
}
