import { useReducedMotion } from 'motion/react';
import { PLAY_MS } from '@/components/replay/replay';
import { useReplay } from '@/components/replay/replayPlayer';
import type { End } from './frame';
import { type Drawn, drawLines } from './glide';
import type { Span } from './lines';
import type { Picture } from './picture';
import { RACE_START, raceStep } from './race';
import { useSinceLast } from './useSinceLast';

const runnersOf = (ends: End[]) => ends.map(({ name, line, opacity }) => ({ name, line, visible: opacity >= 0.5 }));

export function useRace({ scene, to, now, mix }: Picture, ends: End[], margin: number, endsAt: (lines: Drawn[], hands: Span) => End[]) {
  const progress = useReplay(p => p), still = !!useReducedMotion();
  const racing = progress < 1 && !still, seconds = progress * (PLAY_MS / 1000), gliding = mix < 1;
  const [{ race }] = useSinceLast({ scene: scene.key, gliding, race: RACE_START }, was => {
    const filtered = racing && was.scene !== scene.key && !was.gliding;
    const arrived = () => endsAt(drawLines(scene.lines, scene.lines, 1, to, now).filter(l => l.line.length), to);
    const before = filtered ? raceStep(was.race, runnersOf(arrived()), margin, seconds) : was.race;
    const race = raceStep(before, runnersOf(ends), margin, racing && !gliding ? seconds : null);
    return race === was.race && was.scene === scene.key && was.gliding === gliding ? was : { scene: scene.key, gliding, race };
  });
  return { race, seconds, still, racers: [racing, ...scene.lines.keys()].join(), ends: race.order.map(name => ends.find(e => e.name === name)!) };
}
