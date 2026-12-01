export type TableSpec = { smallBlind: number; bigBlind: number; depth: number; key: string };
const STAKES = [[1, 2], [5, 10], [25, 50], [100, 200]] as const;
const DEPTHS = [100, 200, 500, 1000] as const;
export const tableKey = (smallBlind: number, bigBlind: number, depth: number) => `${smallBlind}-${bigBlind}-${depth}bb`;
export const SUPPORTED_TABLES: readonly TableSpec[] = DEPTHS.flatMap(depth => STAKES.map(([smallBlind, bigBlind]) => ({ smallBlind, bigBlind, depth, key: tableKey(smallBlind, bigBlind, depth) })));
