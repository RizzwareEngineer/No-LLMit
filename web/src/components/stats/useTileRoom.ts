import { useEffect, useLayoutEffect } from 'react';
import { clickCounts, roomMarks } from '@/components/paging/tiles';
import { closeTile, forgetTiles, movePointer, onTileState, tileOutOfSight, tileState } from '@/components/paging/tileMoves';

type Room = React.RefObject<HTMLElement | null>;

export function useTileMarks(room: Room) {
  useLayoutEffect(() => {
    const write = () => {
      for (const [name, value] of Object.entries(roomMarks(tileState()))) {
        if (value === null) room.current?.removeAttribute(name); else room.current?.setAttribute(name, value);
      }
    };
    const stop = onTileState(write);
    return () => { stop(); forgetTiles(); };
  }, [room]);
}

export function useSmallOutOfSight(seen: boolean) {
  useLayoutEffect(() => { if (!seen) tileOutOfSight(); }, [seen]);
}

export function useTilePointer() {
  useEffect(() => {
    const onMove = (e: PointerEvent) => movePointer(e.clientX, e.clientY);
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);
}

export function useEscapeCloses() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) closeTile(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function dropEarlyClick(e: React.MouseEvent) {
  if (clickCounts(tileState(), e.timeStamp)) return;
  e.preventDefault();
  e.stopPropagation();
}
