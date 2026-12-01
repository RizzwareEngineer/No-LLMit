import { createContext, useContext, useSyncExternalStore } from "react";
import { unitText, unitTexts } from "@/lib/format";

const STORAGE_KEY = 'nollmit:amounts';
let inBB: boolean | null = null;
let bigBlind = 10;
const listeners = new Set<() => void>();

export function subscribeAmounts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isBB(): boolean {
  if (inBB === null) {
    try {
      inBB = localStorage.getItem(STORAGE_KEY) === 'bb';
    } catch {
      inBB = false;
    }
  }
  return inBB;
}

export function setBB(on: boolean) {
  inBB = on;
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'bb' : 'chips');
  } catch {}
  listeners.forEach(l => l());
}

export function setBigBlind(chips: number) {
  if (chips > 0 && chips !== bigBlind) {
    bigBlind = chips;
    listeners.forEach(l => l());
  }
}

export const TableBigBlind = createContext<number | null>(null);
export function useBigBlind(): number | null {
  const own = useContext(TableBigBlind);
  return useSyncExternalStore(subscribeAmounts, () => (isBB() ? own ?? bigBlind : null), () => null);
}

export function amountParts(chips: number, bb: number | null) {
  const value = bb ? chips / bb : chips;
  return { value, format: { maximumFractionDigits: bb && Math.abs(value) < 100 ? 1 : 0 }, suffix: bb ? ' BB' : '' };
}

export function formatAmount(chips: number, bb: number | null, unit = true): string {
  return unitText(chips, bb, unit);
}

export const useAmountTexts = (chips: number, unit = true): readonly string[] => {
  const own = useContext(TableBigBlind);
  const big = useSyncExternalStore(subscribeAmounts, () => own ?? bigBlind, () => own ?? bigBlind);
  return unitTexts(chips, big, unit);
};
