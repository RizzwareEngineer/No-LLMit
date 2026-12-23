type Box = { left: number; top: number; right: number; bottom: number };
type Cell = Box & { width: number; height: number };

const GAP = 6;
const within = (x: number, low: number, high: number) => Math.max(low, Math.min(x, high));

export function placeBeside(cell: Cell, { width, height }: { width: number; height: number }, room: Box): { left: number; top: number } {
  const lastLeft = room.right - width, lastTop = room.bottom - height;
  const left = within(cell.left + cell.width / 2 - width / 2, room.left, lastLeft), top = within(cell.top + cell.height / 2 - height / 2, room.top, lastTop);
  const above = cell.top - GAP - height;
  const places = [{ left, top: above }, { left, top: cell.bottom + GAP }, { left: cell.right + GAP, top }, { left: cell.left - GAP - width, top }];
  return places.find(p => p.left >= room.left && p.left <= lastLeft && p.top >= room.top && p.top <= lastTop) ?? { left, top: within(above, room.top, lastTop) };
}
