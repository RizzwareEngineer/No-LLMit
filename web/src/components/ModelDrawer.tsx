'use client';

import { type RefObject, useEffect, useRef } from 'react';
import { StatsMessage } from '@/components/StatsPanel';
import ModelFigures from '@/components/model/ModelFigures';
import SheetHead from '@/components/model/SheetHead';
import { type ModelStats, NO_HANDS } from '@/lib/stats';
import { MUTED } from '@/lib/tokens';

function useOpenDialog(dialog: RefObject<HTMLDialogElement | null>, open: boolean) {
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [dialog, open]);
}

function useTopForEach(scroller: RefObject<HTMLElement | null>, name: string | null) {
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [scroller, name]);
}

export default function ModelDrawer({ models, error, name, onClose }: { models: ModelStats[] | null; error: string | null; name: string | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), scroller = useRef<HTMLDivElement>(null);
  useOpenDialog(dialog, !!name);
  useTopForEach(scroller, name);
  const m = models?.find(x => x.name === name);
  return (
    <dialog ref={dialog} className="drawer" aria-labelledby="drawer-title" onClose={onClose} onClick={e => e.target === e.currentTarget && onClose()}>
      <div ref={scroller} data-scroll className="h-full overflow-y-auto overscroll-contain p-s4">
        <SheetHead name={name} model={m?.model} onClose={onClose} />
        {m ? <ModelFigures m={m} /> : (
          <div className="mt-s6">
            {models ? <p className="text-body" style={{ color: MUTED }}>{NO_HANDS}</p> : <StatsMessage error={error} />}
          </div>
        )}
      </div>
    </dialog>
  );
}
