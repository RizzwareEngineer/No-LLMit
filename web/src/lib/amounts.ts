import { createContext, useContext } from "react";
import { formatAmount, unitValue } from "./format";
import { rememberedSwitch } from "./rememberedSwitch";
import { useStore } from "./store";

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

export const useAmountTexts = (chips: number, unit = true): readonly string[] => {
  const own = useContext(TableBigBlind);
  return [formatAmount(chips, null, unit), formatAmount(chips, own ?? 10, unit)];
};
