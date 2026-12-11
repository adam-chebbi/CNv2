import { useEffect, useState } from 'react';

// The alert sounds of the service screens (till, waiter, kitchen, bar). One audio context for the
// page: browsers keep it suspended until a first touch, so every screen shows « Activer le son »
// while it is blocked. Each kind of alert has its own sound, so staff know what happened without
// looking. A snooze silences everything for 2 minutes; there is no permanent mute.

export type AlertSound =
  | 'qr_order' // new QR order: soft rising chime (do-mi-sol)
  | 'call_waiter' // waiter call: insistent bell, two quick double rings
  | 'bill' // bill asked: two descending tones
  | 'ready' // dish ready: three quick rising beeps
  | 'idle_table' // table without a new order: two long low tones
  | 'new_prep' // new order on the kitchen / bar screen: one clear beep
  | 'urgent_prep' // urgent order on the kitchen / bar screen
  | 'cancel' // cancellation requested
  | 'alarm' // looping alarm of the kitchen / bar (late line)
  | 'other';

type Note = { freq: number; at: number; dur: number; wave: OscillatorType; gain: number };
const n = (freq: number, at: number, dur: number, wave: OscillatorType = 'sine', gain = 0.3): Note => ({ freq, at, dur, wave, gain });

const SOUNDS: Record<AlertSound, Note[]> = {
  qr_order: [n(1047, 0, 0.18, 'sine', 0.35), n(1319, 0.16, 0.18, 'sine', 0.35), n(1568, 0.32, 0.4, 'sine', 0.35)],
  call_waiter: [0, 0.14, 0.5, 0.64].map((at) => n(1760, at, 0.1, 'square', 0.18)),
  bill: [n(988, 0, 0.22, 'triangle', 0.35), n(659, 0.26, 0.35, 'triangle', 0.35)],
  ready: [n(784, 0, 0.12), n(988, 0.15, 0.12), n(1175, 0.3, 0.22)],
  idle_table: [n(440, 0, 0.45, 'triangle', 0.3), n(440, 0.6, 0.45, 'triangle', 0.3)],
  new_prep: [n(880, 0, 0.18, 'sine', 0.35)],
  urgent_prep: [n(1100, 0, 0.12, 'square', 0.2), n(1100, 0.2, 0.12, 'square', 0.2), n(1100, 0.4, 0.12, 'square', 0.2)],
  cancel: [n(440, 0, 0.25, 'sawtooth', 0.15), n(440, 0.33, 0.25, 'sawtooth', 0.15)],
  alarm: [n(660, 0, 0.25, 'square', 0.18), n(880, 0.28, 0.25, 'square', 0.18), n(660, 0.56, 0.25, 'square', 0.18), n(880, 0.84, 0.25, 'square', 0.18)],
  other: [n(880, 0, 0.15)],
};

let audio: AudioContext | null = null;
export const audioCtx = (): AudioContext | null => {
  try {
    audio ??= new AudioContext();
    return audio;
  } catch {
    return null;
  }
};

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// Any first touch on the page unlocks the sound (the browser allows it after a gesture).
if (typeof window !== 'undefined') {
  const unlock = () => {
    const ctx = audioCtx();
    if (ctx && ctx.state !== 'running') void ctx.resume().then(notify).catch(() => undefined);
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

export const unlockSound = async (): Promise<boolean> => {
  const ctx = audioCtx();
  if (!ctx) return false;
  try {
    await ctx.resume();
  } catch {
    /* still blocked */
  }
  notify();
  return ctx.state === 'running';
};

let snoozedUntil = 0;
export const snoozeAlerts = (minutes = 2) => {
  snoozedUntil = Date.now() + minutes * 60_000;
  notify();
};
export const snoozeLeft = (): number => Math.max(0, snoozedUntil - Date.now());

const lastPlayed: Partial<Record<AlertSound, number>> = {};

/** Plays a sound now (unless snoozed, blocked, or the same sound played less than 3 s ago). */
export const playSound = (sound: AlertSound): boolean => {
  const ctx = audioCtx();
  if (!ctx || ctx.state !== 'running' || snoozeLeft() > 0) return false;
  if (Date.now() - (lastPlayed[sound] ?? 0) < 3000) return false;
  lastPlayed[sound] = Date.now();
  const t0 = ctx.currentTime;
  for (const note of SOUNDS[sound]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = note.wave;
    o.frequency.value = note.freq;
    // Short fade in and out so the notes don't click.
    g.gain.setValueAtTime(0, t0 + note.at);
    g.gain.linearRampToValueAtTime(note.gain, t0 + note.at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + note.at + note.dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + note.at);
    o.stop(t0 + note.at + note.dur + 0.02);
  }
  return true;
};

/** Sound state for the screens: blocked by the browser, and the snooze left (re-rendered each second while snoozed). */
export const useSoundState = () => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    const timer = window.setInterval(() => {
      if (snoozeLeft() > 0 || audioCtx()?.state !== 'running') l();
    }, 1000);
    return () => {
      listeners.delete(l);
      window.clearInterval(timer);
    };
  }, []);
  return { blocked: audioCtx()?.state !== 'running', snoozeLeft: snoozeLeft() };
};

// Repeating reminders, shared by every mounted copy of the notifications (one ring per alert).
const lastRang = new Map<string, number>();

/**
 * Rings the alerts that are new, or due again: each alert gives its id, its sound and how often it
 * repeats while it lasts (0 = once). Alerts gone are forgotten, so they ring again if they come back.
 */
export const ringDue = (scope: string, alerts: { id: string; sound: AlertSound; repeatMs: number }[], priority: AlertSound[]): void => {
  const now = Date.now();
  alerts = alerts.map((a) => ({ ...a, id: `${scope}|${a.id}` }));
  const live = new Set(alerts.map((a) => a.id));
  for (const id of [...lastRang.keys()]) if (id.startsWith(`${scope}|`) && !live.has(id)) lastRang.delete(id);
  if (snoozeLeft() > 0 || audioCtx()?.state !== 'running') return;
  const due = alerts.filter((a) => {
    const last = lastRang.get(a.id);
    return last === undefined || (a.repeatMs > 0 && now - last >= a.repeatMs);
  });
  if (due.length === 0) return;
  due.forEach((a) => lastRang.set(a.id, now));
  // Different kinds due together play one after the other.
  const kinds = [...new Set(due.map((a) => a.sound))].sort((x, y) => priority.indexOf(x) - priority.indexOf(y));
  kinds.forEach((k, i) => window.setTimeout(() => playSound(k), i * 1300));
};

/** Marks alerts as already rung (the screen just loaded: nothing new happened). */
export const markRung = (scope: string, ids: string[]): void => {
  const now = Date.now();
  ids.forEach((id) => lastRang.set(`${scope}|${id}`, now));
};
