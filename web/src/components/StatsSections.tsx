'use client';

import { memo } from 'react';
import { PhoneStats } from '@/components/stats/PhoneStats';
import type { StatsProps } from '@/components/stats/useStatsView';
import { WideStats } from '@/components/stats/WideStats';
import { useLayout } from '@/lib/layout';

export default memo(function StatsSections(props: StatsProps) {
  return useLayout() === 'phone' ? <PhoneStats {...props} /> : <WideStats {...props} />;
});
