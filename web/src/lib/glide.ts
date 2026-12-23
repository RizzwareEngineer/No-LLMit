import { cubicBezier } from 'motion/react';
import { EASE_CURVE } from '@/lib/tokens';

export const GLIDE_MS = 500;
const glideEase = cubicBezier(...EASE_CURVE);
export const GLIDE = { duration: GLIDE_MS / 1000, ease: (t: number) => { const v = glideEase(t); return v > 1 - 3e-4 ? 1 : v; } } as const;
export const OUT = { duration: 0.12, ease: 'easeOut' } as const;
