import { useEffect, useEffectEvent, useState } from 'react';
import type { Status } from '@/components/live/status';
import StickyBar, { PhoneBar } from '@/components/StickyBar';
import TabBar from '@/components/TabBar';
import { pictureK, type useLayout } from '@/lib/layout';
import { BAR_H } from '@/lib/stageFit';
import type { TableView } from '@/lib/stream';
import type { KeyedTable } from '@/lib/tables';

type Layout = ReturnType<typeof useLayout>;

function useTableInView(layout: Layout, sliding: boolean) {
  const [inView, setInView] = useState(true), [scrolled, setScrolled] = useState(false);
  const isSliding = useEffectEvent(() => sliding);
  useEffect(() => {
    let first = true;
    const seen = new Map<Element, boolean>();
    const io = new IntersectionObserver(es => {
      for (const e of es) seen.set(e.target, e.isIntersecting);
      if (isSliding()) return;
      setInView([...seen.values()].some(Boolean));
      if (!first) setScrolled(true);
      first = false;
    }, { rootMargin: `-${BAR_H * pictureK()}px 0px 0px 0px` });
    document.querySelectorAll('#table, #table [data-oval]').forEach(e => io.observe(e));
    return () => io.disconnect();
  }, [layout]);
  return { inView, scrolled };
}

export default function Bars({ layout, status, table, tables, sliding }: { layout: Layout; status: Status; table: TableView; tables: KeyedTable[]; sliding: boolean }) {
  const { inView, scrolled } = useTableInView(layout, sliding), blank = !table.gameState?.players.length;
  return (
    <>
      <header aria-label="Table status">
        {layout !== 'phone' && <StickyBar show={!inView} slide={scrolled} blank={blank} status={status} tables={tables} />}
        {layout !== 'desk' && <PhoneBar blank={blank} status={status} handNumber={table.gameState?.handNumber ?? 0} />}
      </header>
      {layout !== 'desk' && <TabBar tableInView={inView} />}
    </>
  );
}
