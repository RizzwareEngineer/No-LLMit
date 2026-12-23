import { NAMES, STRIP, TOTALS } from '@/components/matchups/size';
import { MINI_CHROME } from '@/components/profiles/Profiles';
import { SEATS } from '@/lib/tables';
import { gaps, muColumn, muRow } from '@/components/matchups/matrixFit';
import { H, W } from '@/components/trends/series';

export const ASIDE = 'flex flex-wrap items-center gap-x-s4 gap-y-s1 min-w-0';

const REPLAY_BAR = 28, TILE_FRAME = 72, MU_SIDES = 32, MU_V = TILE_FRAME + STRIP;
const ROOM = '(100svh - var(--spacing-bar) * var(--k, 1) - var(--bar-h, 0px) - var(--top) - var(--below)) / var(--sz, 1)';
export const WIDE = 'h-full w-full max-w-(--block-w) mx-auto flex flex-col justify-center [zoom:var(--sz,1)] [--bar-k:1] pt-[calc((var(--spacing-bar)*var(--k,1)+var(--top))/var(--sz,1))] pb-[calc((var(--below-edge)+var(--bar-h,0px))/var(--sz,1))]';
export const WIDE_VARS = {
  '--block-w': 'calc(var(--col-w, 1328px) / var(--sz, 1))',
  '--p': `var(--prof-w, ${NAMES + MINI_CHROME}px)`,
  '--names': `var(--mu-names, ${NAMES}px)`,
  '--col2': 'calc(var(--block-w) - var(--p) - var(--spacing-s3))',
  '--mw': 'calc(var(--mu-w) - var(--names))',
  '--rows': `calc(${ROOM} - ${REPLAY_BAR}px - var(--spacing-s3))`,
  '--r1-max': `calc((var(--block-w) - 32px) * ${(H / W).toFixed(5)} + ${TILE_FRAME}px)`,
  '--row2': muRow('var(--rows)', 'var(--block-w)', 'var(--col2)', 'var(--block-w) - var(--spacing-s3)', 'var(--names)', MU_SIDES, MU_V, 'var(--r1-max)'),
  '--row1': 'min(var(--rows) - var(--row2), var(--r1-max))',
  '--mini-row': `calc((var(--row2) - ${TILE_FRAME}px) / ${SEATS + 1})`,
  '--block-h': 'calc(var(--row1) + var(--spacing-s3) + var(--row2))',
  '--mu-col': muColumn('var(--block-w) - var(--spacing-s3)', 'var(--row2)', 'var(--names)', MU_SIDES, MU_V, gaps(SEATS)),
  '--mu-w': `calc(var(--mu-col) - ${MU_SIDES}px)`,
  '--mu-h': `calc(var(--row2) - ${TILE_FRAME}px)`,
  '--card-m': `calc(var(--block-w) - 32px - var(--names) - ${TOTALS}px)`,
  '--card-mh': `calc(var(--card-m) * tan(atan2(var(--row2) - ${MU_V}px, var(--mw))))`,
} as React.CSSProperties;
