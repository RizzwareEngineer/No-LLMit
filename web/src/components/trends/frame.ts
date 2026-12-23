import { stack } from './labelStack';
import { H, W } from './series';
import { TYPE } from '@/lib/type';
import type { Drawn } from './glide';
import type { Line, Span } from './lines';

export type Box = { width: number; height: number };
export type Size = Box & {
  box: Box;
  scale: number;
  unit: number;
  text: number;
  left: number;
  right: number;
  labelGap: number;
  labelRoom: (widest: number) => number;
  handMarks: (width: number) => number;
};

export const LEGEND_HEIGHT = 68;
export const logoSize = (unit: number) => Math.round(15 * unit);
const LABEL = { room: 250, height: 22, gap: 10, slack: 6, apart: 3 };
const FIGURE = 0.62;

export function deskSize(box: Box, legend: number): Size {
  const scale = Math.min(box.width / W, (box.height - legend) / H);
  const unit = scale > 0 ? Math.max(Math.min(1.5, 1 / scale), TYPE.small / (TYPE.body * scale)) : 1, text = TYPE.body * unit;
  const width = scale > 0 ? Math.max(W, box.width / scale) : W;
  return {
    box, width, height: H, scale, unit, text,
    left: 10 + text * FIGURE * 8, right: 0, labelGap: LABEL.gap,
    labelRoom: widest => Math.min(LABEL.room * unit, widest + LABEL.gap + LABEL.slack),
    handMarks: () => 10,
  };
}

export function phoneSize(box: Box, legend: number): Size {
  const width = Math.max(box.width, 200), text = TYPE.body;
  return {
    box, width, height: Math.max(Math.min(200, (box.width * H) / W), box.height - legend), scale: 1, unit: 1, text,
    left: 10 + text * FIGURE * 7, right: 12, labelGap: 12,
    labelRoom: () => Math.min(LABEL.room, Math.round(width * 0.3)),
    handMarks: width => Math.max(3, Math.floor(width / 70)),
  };
}

export type Frame = ReturnType<typeof frameOf>;
export function frameOf(size: Size, widestLabel: number, hands: Span, heights: Span) {
  const { left, text } = size, room = size.labelRoom(widestLabel);
  const top = text + 14, width = size.width - left - size.right - room, height = size.height - top - (text + 10 + text + 8);
  return {
    full: { width: size.width, height: size.height }, text, unit: size.unit, left, top, right: left + width, rightAir: size.right, bottom: top + height, width, height, hands, heights,
    handMarks: size.handMarks(width),
    label: { room, most: room - size.labelGap, height: LABEL.height * size.unit },
    x: (hand: number) => left + ((hand - hands[0]) / (hands[1] - hands[0] || 1)) * width,
    y: (value: number) => top + ((heights[1] - value) / (heights[1] - heights[0] || 1)) * height,
  };
}

export const inFrame = ({ top, bottom }: Pick<Frame, 'top' | 'bottom'>, y: number) => Math.min(Math.max(y, top), bottom);

export const pathOf = ({ x, y }: Pick<Frame, 'x' | 'y'>, line: Line) => line.map(([hand, value], i) => `${i ? 'L' : 'M'}${x(hand)},${y(value)}`).join('');

export function settledPath(frame: Frame, line: Line, settledAt: number) {
  const [low, high] = [Math.min(...frame.heights), Math.max(...frame.heights)];
  return pathOf(frame, line.map(([hand, value]) => [hand, hand < settledAt ? Math.min(Math.max(value, low), high) : value]));
}

export type End = { name: string; value: number; text: string; x: number; y: number; beyond: number; opacity: number; line: Line };

export function lineEnd(frame: Frame, { name, line, opacity }: Drawn, firstHand: number, textOf: (value: number) => string): End {
  const [hand, value] = line.at(-1)!;
  const x = frame.x(hand), raw = frame.y(value), y = inFrame(frame, raw);
  const grown = Math.min(1, Math.max(0, (x - Math.max(frame.left, frame.x(firstHand))) / 24), Math.max(0, (x - frame.left) / 48));
  return { name, value, text: textOf(value), x, y, beyond: Math.sign(raw - y), opacity: opacity * grown, line };
}

export type PlacedEnd = End & { labelX: number; labelY: number };

export function placeLabels({ label: { most, height }, unit, top, bottom }: Frame, ends: End[]): PlacedEnd[] {
  const labels = ends.map(e => ({ x: e.x + LABEL.gap, w: Math.min(most, (38 + (e.name.length + e.text.length) * 7.2) * unit), y: e.y }));
  const ys = stack(labels, height + LABEL.apart, top + height / 2, bottom - height / 2);
  return ends.map((end, i) => ({ ...end, labelX: labels[i].x, labelY: ys[i] }));
}
