'use client';

/**
 * The cases, for the UI and for the assistant's tools: the one place a case is opened, an entry is
 * appended, and the result is written to this device.
 *
 * Every entry goes through `append` in lib/diagnosis/case.ts - the rules live there - and this
 * hook adds only the two things a pure function cannot: the latest case held in a ref, so two
 * appends made in the same tick (a probe, then what was seen during it) build on each other and
 * not on a stale render; and the write to the store after each one.
 *
 * A save that fails does not lose the entry: the case stays in memory and `storeError` says so.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { append, newCase, type Appended, type Case, type EntryBody, type Symptom, type Where } from '@/lib/diagnosis/case';
import { playbookFor } from '@/lib/diagnosis/playbooks';
import { deleteCase, listCases, newCaseId, putCase } from '@/lib/diagnosis/store';
import type { Condition } from '@/lib/kombi/observe';
import type { Actor, ProbeRecord } from '@/lib/kombi/probe';
import type { KombiVariant } from '@/lib/kombi/protocol';

export type OpenCase = { symptom: Symptom; where: Where; words: string; subject: string | null };

export function useCases() {
  const [list, setList] = useState<Case[]>([]);
  const [current, setCurrent] = useState<Case | null>(null);
  const [storeError, setStoreError] = useState(false);
  const currentRef = useRef<Case | null>(null);

  useEffect(() => {
    let alive = true;
    listCases()
      .then((all) => alive && setList(all))
      .catch(() => alive && setStoreError(true));
    return () => {
      alive = false;
    };
  }, []);

  const hold = useCallback((c: Case | null) => {
    currentRef.current = c;
    setCurrent(c);
  }, []);

  const save = useCallback((c: Case) => {
    setList((prev) => [c, ...prev.filter((x) => x.id !== c.id)].sort((a, b) => b.createdAt - a.createdAt));
    putCase(c).then(
      () => setStoreError(false),
      () => setStoreError(true),
    );
  }, []);

  /** Appends to the case in hand. Refused with `closed` when there is none. */
  const add = useCallback(
    (body: EntryBody, by: Actor = 'screen'): Appended => {
      const c = currentRef.current;
      if (!c) return { ok: false, reason: 'closed' };
      const r = append(c, body, by, Date.now());
      if (r.ok) {
        hold(r.case);
        save(r.case);
      }
      return r;
    },
    [hold, save],
  );

  /** Opens a case with its mandate and the playbook's plan, and takes it in hand. */
  const open = useCallback(
    (m: OpenCase, ctx: { practice: boolean; variant: KombiVariant | null }, by: Actor = 'screen'): Appended => {
      const now = Date.now();
      hold(newCase({ id: newCaseId(now), at: now, practice: ctx.practice, variant: ctx.variant }));
      const first = add({ kind: 'mandate', ...m }, by);
      if (!first.ok) {
        hold(null);
        return first;
      }
      return add({ kind: 'plan', steps: playbookFor(m.symptom, ctx.variant) }, by);
    },
    [add, hold],
  );

  /** A probe as an entry of the case in hand, with what the person was doing to the board. */
  const addProbe = useCallback(
    (probe: ProbeRecord, conditions: Condition[] = [], by: Actor = 'screen') => add({ kind: 'probe', probe, conditions }, by),
    [add],
  );

  const select = useCallback(
    (id: string | null) => hold(id === null ? null : (list.find((c) => c.id === id) ?? null)),
    [hold, list],
  );

  /** Removes a case from this device. The screen's only. */
  const remove = useCallback(
    (id: string) => {
      if (currentRef.current?.id === id) hold(null);
      setList((prev) => prev.filter((c) => c.id !== id));
      deleteCase(id).catch(() => setStoreError(true));
    },
    [hold],
  );

  /** The case in hand as of this instant - for a handler that runs between renders. */
  const peek = useCallback(() => currentRef.current, []);

  return { list, current, storeError, open, add, addProbe, select, remove, peek };
}

export type UseCases = ReturnType<typeof useCases>;
