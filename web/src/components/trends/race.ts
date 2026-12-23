import { crossing } from '@/components/replay/timeline';
import type { Line } from './lines';

const MARK_SECONDS = 4, NEXT_MARK_SECONDS = 3, SAME_PAIR_SECONDS = 12;
const GLOW = { seconds: 1.2, in: 0.2, out: 0.4 };

type Runner = { name: string; line: Line; visible: boolean };
export type Overtake = { winner: string; loser: string; lead: boolean; visible: boolean };
export type Mark = { winner: string; hand: number; value: number; at: number };
export type Race = { order: string[]; overtakes: Overtake[]; mark: Mark | null; markedAt: Record<string, number> };
export const RACE_START: Race = { order: [], overtakes: [], mark: null, markedAt: {} };

const meeting = (winner: Line, loser: Line) => crossing(winner, loser, winner.slice(-24).map(([hand]) => hand)) ?? winner.at(-1)!;

function sortRunners(was: string[], runners: Runner[], margin: number) {
  const value = new Map(runners.map(r => [r.name, r.line.at(-1)![1]])), known = new Set(was);
  const arriving = [...value.keys()].filter(name => !known.has(name)).sort((a, b) => value.get(b)! - value.get(a)!);
  const order = [...was.filter(name => value.has(name)), ...arriving], leader = order.find(name => known.has(name));
  const passes: { winner: string; loser: string; first: boolean }[] = [];
  for (let i = 1; i < order.length; i++) {
    for (let j = i; j > 0 && value.get(order[j])! > value.get(order[j - 1])! + (known.has(order[j]) ? margin : 0); j--) {
      const [loser, winner] = [order[j - 1], order[j]];
      if (known.has(winner) && known.has(loser)) passes.push({ winner, loser, first: j === 1 });
      [order[j - 1], order[j]] = [winner, loser];
    }
  }
  return { order, passes: passes.map(({ first, ...pass }) => ({ ...pass, lead: first && pass.winner === order[0] && pass.winner !== leader })) };
}

export function raceStep(was: Race, runners: Runner[], margin: number, seconds: number | null): Race {
  const { order, passes } = sortRunners(was.order, runners, margin);
  const moved = order.join('|') !== was.order.join('|');
  if (seconds === null) return moved || was.mark ? { ...was, order, mark: null } : was;

  const byName = new Map(runners.map(r => [r.name, r])), markedAt = { ...was.markedAt };
  let mark = was.mark && seconds >= was.mark.at && seconds - was.mark.at < MARK_SECONDS ? was.mark : null;
  for (const { winner, loser } of passes) {
    const pair = [winner, loser].sort().join('|'), [a, b] = [byName.get(winner)!, byName.get(loser)!];
    const tooSoon = (mark && seconds - mark.at < NEXT_MARK_SECONDS) || seconds - (markedAt[pair] ?? -Infinity) < SAME_PAIR_SECONDS;
    if (tooSoon || !a.visible || !b.visible) continue;
    const [hand, value] = meeting(a.line, b.line);
    mark = { winner, hand, value, at: seconds };
    markedAt[pair] = seconds;
  }
  if (!passes.length) return moved || mark !== was.mark ? { ...was, order, mark } : was;
  const visible = (name: string) => byName.get(name)!.visible;
  return { order, mark, markedAt, overtakes: passes.map(p => ({ ...p, visible: visible(p.winner) || visible(p.loser) })) };
}

export function markLook(mark: Mark | null, seconds: number) {
  if (!mark) return { glow: 0, opacity: 0 };
  const age = seconds - mark.at;
  return {
    glow: age < GLOW.seconds ? Math.min(1, age / GLOW.in, (GLOW.seconds - age) / GLOW.out) : 0,
    opacity: 1 - age / MARK_SECONDS,
  };
}
