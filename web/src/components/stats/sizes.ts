import { NAMES, STRIP, TOTALS } from '@/components/matchups/size';
import { MINI_CHROME } from '@/components/profiles/Profiles';
import { SEATS } from '@/lib/constants';
import { gaps, muColumn, muRow } from '@/components/matchups/matrixFit';
import { H, W } from '@/components/trends/series';

export const ASIDE = 'flex flex-wrap items-center gap-x-s4 gap-y-s1 min-w-0';

const MARGIN = 'var(--top)';
const BELOW = 'var(--below)';
const A = (H / W).toFixed(5);
const ROOM = `(100svh - var(--spacing-bar) * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW})`;
export const BLOCK = 'h-full w-full md:max-w-(--block-w) mx-auto flex flex-col justify-center';
const MU_SIDES = 32, MU_FRAME = 72;
const MU_V = MU_FRAME + STRIP;
export const BLOCK_VARS = {
  '--block-w': 'calc(var(--col-w, 1328px) / var(--k, 1))',
  '--p': `var(--prof-w, ${NAMES + MINI_CHROME}px)`,
  '--names': `var(--mu-names, ${NAMES}px)`,
  '--col2': 'calc(var(--block-w) - var(--p) - var(--spacing-s3))',
  '--mw': 'calc(var(--mu-w) - var(--names))',
  '--rows': `calc(${ROOM} - var(--spacing-s3))`,
  '--r1-max': `calc((var(--block-w) - 32px) * ${A} + 72px)`,
  '--row2': muRow('var(--rows)', 'var(--block-w)', 'var(--col2)', 'var(--block-w) - var(--spacing-s3)', 'var(--names)', MU_SIDES, MU_V, 'var(--r1-max)'),
  '--row1': 'min(var(--rows) - var(--row2), var(--r1-max))',
  '--mini-row': 'calc((var(--row2) - 72px) / 10)',
  '--block-h': 'calc(var(--row1) + var(--spacing-s3) + var(--row2))',
  '--mu-col': muColumn('var(--block-w) - var(--spacing-s3)', 'var(--row2)', 'var(--names)', MU_SIDES, MU_V, gaps(SEATS)),
  '--mu-w': `calc(var(--mu-col) - ${MU_SIDES}px)`,
  '--mu-h': `calc(var(--row2) - ${MU_FRAME}px)`,
  '--card-m': `calc(var(--block-w) - 32px - var(--names) - ${TOTALS}px)`,
  '--card-mh': `calc(var(--card-m) * tan(atan2(var(--row2) - ${MU_V}px, var(--mw))))`,
} as React.CSSProperties;
const WIDE_ROOM = `((100svh - var(--spacing-bar) * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW}) / var(--sz, 1) - var(--rb, 0px))`;
export const WIDE_VARS = { ...BLOCK_VARS, '--block-w': 'calc(var(--col-w, 1328px) / var(--sz, 1))', '--rows': `calc(${WIDE_ROOM} - var(--spacing-s3))` } as React.CSSProperties;
export const WIDE = `pt-[calc(var(--spacing-bar)*var(--k,1)+var(--top))] pb-[calc(var(--below-edge)+var(--bar-h,0px))] md:[zoom:var(--sz,1)] md:[--bar-k:1] md:pt-[calc((var(--spacing-bar)*var(--k,1)+var(--top))/var(--sz,1))] md:pb-[calc((var(--below-edge)+var(--bar-h,0px))/var(--sz,1))]`;
