'use client';

import { memo } from 'react';
import { PhoneStats } from './PhoneStats';
import type { StatsProps } from './useStatsView';
import { WideStats } from './WideStats';
import { useLayout } from '@/lib/layout';

export default memo(function Stats(props: StatsProps) {
  return useLayout() === 'phone' ? <PhoneStats {...props} /> : <WideStats {...props} />;
});
