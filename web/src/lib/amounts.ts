import { createContext, useContext } from "react";
import { unitText, unitTexts, unitValue } from "@/lib/format";
import { rememberedSwitch } from "@/lib/rememberedSwitch";
import { useStore } from "@/lib/store";

export const inBB = rememberedSwitch('nollmit:amounts', 'bb', 'chips');

export const TableBigBlind = createContext<number | null>(null);
export function useBigBlind(): number | null {
  const own = useContext(TableBigBlind);
  return useStore(inBB, false) ? own : null;
}

export function amountParts(chips: number, bb: number | null) {
  const { value, digits } = unitValue(chips, bb);
  return { value, format: { maximumFractionDigits: digits }, suffix: bb ? ' BB' : '' };
}

export function formatAmount(chips: number, bb: number | null, unit = true): string {
  return unitText(chips, bb, unit);
}

export const useAmountTexts = (chips: number, unit = true): readonly string[] => {
  const own = useContext(TableBigBlind);
  return unitTexts(chips, own ?? 10, unit);
};
