// The owner's supported tables: stakes 1/2, 5/10, 25/50 and 100/200, each at a starting stack of 100, 200, 500 and
// 1000 bb. In priority order (which tables exist as the count grows): 100 bb at every stake, then 200 bb at every stake
// (8 tables), then 500 bb, then 1000 bb (16). The one list on the web side; the engine plays the ones its TABLES names.
export type TableSpec = { smallBlind: number; bigBlind: number; depth: number; key: string };
const STAKES = [[1, 2], [5, 10], [25, 50], [100, 200]] as const;
const DEPTHS = [100, 200, 500, 1000] as const;
// The engine's key for a table (engine/api/table.go's tableConfig.key), e.g. "5-10-200bb".
export const tableKey = (smallBlind: number, bigBlind: number, depth: number) => `${smallBlind}-${bigBlind}-${depth}bb`;
export const SUPPORTED_TABLES: readonly TableSpec[] = DEPTHS.flatMap(depth => STAKES.map(([smallBlind, bigBlind]) => ({ smallBlind, bigBlind, depth, key: tableKey(smallBlind, bigBlind, depth) })));
