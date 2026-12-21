'use client';

/**
 * ASSISTANT - whether the owner's AI can reach this tab, and how that is going.
 *
 * The family's switch (tsunagi-m-chrome section 2; MONITORING's useAssistantBridge), with the
 * family's keys, so it behaves here as it does in the other apps.
 *
 * Off until the owner switches it on, on this device, after reading what it sends
 * (components/AiSwitch.tsx). Remembered per device.
 *
 * `allowed` is the ACW build, its first-run notice answered, and an owner signed in - what every
 * send in this build waits on (lib/sync/ownerApi.ts). Not allowed means not even read: a release
 * build reads and writes no key its privacy policy does not name, and a visitor's tab asks for no
 * ticket.
 *
 * Every call that arrives is answered by `callTool` (lib/assist/tools.ts) against the screen's own
 * functions (lib/assist/bench.ts). The relay holds a read-only grant to the tools the hello marks
 * `read`; the rules that matter - the owner's word, ON THE BENCH confirmed on the screen, `mayRun` -
 * are the tab's, and hold whatever the relay sends.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BridgeClient, type BridgeStatus } from '@/lib/assist/bridgeClient';
import { helloOf } from '@/lib/assist/hello';
import { askTicket } from '@/lib/assist/ticket';
import { callTool, type Bench } from '@/lib/assist/tools';
import { useVariant } from '@/lib/domain/variant';
import { sendGate } from '@/lib/sync/ownerApi';

export const ASSISTANT_KEY = 'assistant-bridge:v1';
/** A random id this device keeps, so the relay can tell this device's own stale socket from another
 *  device's and replace it at once. Says nothing about the device or its owner. */
export const DEVICE_ID_KEY = 'assistant-bridge:id';

/** Why the switch cannot be used: the notice first, then a sign-in; `unknown` while m3 cannot say. */
export type AssistantNeeds = 'notice' | 'sign-in' | 'unknown' | null;

const OFF: BridgeStatus = { state: 'off', why: null, retryIn: null, calls: 0, last: null, holder: null, catalog: null };

/** This page's answer when storage refuses, so the switch still works for the session. */
let memoryOn: boolean | null = null;
let memoryId: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

const readOn = (): boolean => {
  if (memoryOn !== null) return memoryOn;
  try {
    return localStorage.getItem(ASSISTANT_KEY) === 'on';
  } catch {
    return false;
  }
};

/** This device's id: made once, kept per device, 22 URL-safe characters. */
export function deviceId(): string {
  let kept: string | null = memoryId;
  try {
    kept = localStorage.getItem(DEVICE_ID_KEY) ?? memoryId;
  } catch {
    /* this page keeps it in memory instead */
  }
  if (kept && /^[A-Za-z0-9_-]{16,64}$/.test(kept)) return kept;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  memoryId = id;
  try {
    localStorage.setItem(DEVICE_ID_KEY, id);
  } catch {
    /* kept in memory */
  }
  return id;
}

/** A phone or a computer: the name this device answers as. No name is asked of the owner here. */
export function deviceLabel(): string {
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  return coarse ? 'phone' : 'PC';
}

const buildId = (): string => {
  try {
    return document.querySelector('meta[name="build-id"]')?.getAttribute('content') ?? '';
  } catch {
    return '';
  }
};

export function useAssistant(input: {
  /** The first-run dialog still covers the app. */
  noticeOpen: boolean;
  /** The screen's functions, as of the last render (lib/assist/bench.ts). */
  bench: Bench;
}) {
  const preview = useVariant() === 'preview';
  const asks = preview && !input.noticeOpen;

  /* Who the gate says is here. Asked once the notice is answered, and again when the window comes
     back or the network does - a sign-in happens in another tab, and lapses while this one sleeps. */
  const [gate, setGate] = useState<Awaited<ReturnType<typeof sendGate>> | null>(null);
  useEffect(() => {
    if (!asks) return;
    let alive = true;
    const ask = () => void sendGate().then((s) => alive && setGate(s));
    ask();
    window.addEventListener('focus', ask);
    window.addEventListener('online', ask);
    return () => {
      alive = false;
      window.removeEventListener('focus', ask);
      window.removeEventListener('online', ask);
    };
  }, [asks]);

  const allowed = asks && gate === 'active';
  const needs: AssistantNeeds = !preview || allowed ? null : !asks || gate === 'notice' || gate === null ? 'notice' : gate === 'expired' ? 'sign-in' : 'unknown';

  // A store rather than state set from an effect: read only while allowed, never in the prerender.
  const on = useSyncExternalStore(subscribe, useCallback(() => allowed && readOn(), [allowed]), () => false);
  const [status, setStatus] = useState<BridgeStatus>(OFF);
  const clientRef = useRef<BridgeClient | null>(null);
  const benchRef = useRef(input.bench);
  useEffect(() => {
    benchRef.current = input.bench;
  });

  const setOn = useCallback(
    (next: boolean) => {
      if (!allowed) return;
      try {
        if (next) localStorage.setItem(ASSISTANT_KEY, 'on');
        else localStorage.removeItem(ASSISTANT_KEY);
        memoryOn = null;
      } catch {
        memoryOn = next;
      }
      listeners.forEach((cb) => cb());
    },
    [allowed],
  );

  useEffect(() => {
    if (!allowed || !on) return;
    const client = new BridgeClient({
      ticket: askTicket,
      answer: (tool, args) => callTool(tool, args, benchRef.current, ['read', 'control']),
      hello: () => ({ ...helloOf(buildId()), variant: 'preview', device: deviceLabel() }),
      deviceId,
      onStatus: setStatus,
    });
    clientRef.current = client;
    client.start();
    return () => {
      client.stop();
      clientRef.current = null;
    };
  }, [allowed, on]);

  const takeover = useCallback(() => clientRef.current?.takeover(), []);

  return { preview, allowed, needs, on, setOn, takeover, status: on ? status : OFF };
}

export type UseAssistant = ReturnType<typeof useAssistant>;
