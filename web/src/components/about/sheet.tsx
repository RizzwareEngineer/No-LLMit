'use client';

import { Eye, X } from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { PILL } from '@/lib/controls';
import { stepInfo, type Cover, type Side, type Step } from '@/lib/aboutSteps';
import { BLUE, EASE_CURVE, MUTED, TEXT } from '@/lib/tokens';

export const LIT_TEXT = { background: 'rgba(35, 131, 226, 0.18)', color: TEXT } as const;
export const DIM = 'opacity-35';
const STRONG_TEXT = { background: 'rgba(35, 131, 226, 0.28)', color: TEXT, boxShadow: `inset 0 -2px 0 ${BLUE}` } as const;
const QUIET_TEXT = { background: 'rgba(35, 131, 226, 0.05)' } as const;
export const BOX = { background: 'rgba(55, 53, 47, 0.04)', color: TEXT } as const;

export const hover = (k: string, onHot: (k: string | null, on: boolean) => void) => ({
  onPointerEnter: () => onHot(k, true),
  onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') onHot(k, false); },
});

export function Part({ k, lit, attr, onHot, children }: { k: string; lit: boolean | 'strong'; attr: string; onHot: (k: string | null, on: boolean) => void; children: React.ReactNode }) {
  return (
    <span {...{ [attr]: k }} data-lit={lit || undefined} {...hover(k, onHot)} onClick={() => onHot(k, true)}
      className="rounded-sm cursor-default motion-safe:transition-[background-color] [box-decoration-break:clone]" style={lit === 'strong' ? STRONG_TEXT : lit ? LIT_TEXT : QUIET_TEXT}>
      {children}
    </span>
  );
}

export function Block({ id, title, note, lit = false, dim = false, onHot, pre = true, children }: { id: string; title?: string; note?: string; lit?: boolean; dim?: boolean; onHot?: (on: boolean) => void; pre?: boolean; children: React.ReactNode }) {
  return (
    <section data-prompt={id} data-lit={lit || undefined} aria-labelledby={title ? `about-${id}` : undefined}
      onPointerEnter={onHot && (() => onHot(true))}
      onPointerLeave={onHot && (e => { if (e.pointerType !== 'touch') onHot(false); })}
      className={`flex flex-col gap-s2 min-w-0 motion-safe:transition-opacity ${dim ? DIM : ''}`}>
      {title && <h4 id={`about-${id}`} className="flex items-baseline gap-s2 caps whitespace-nowrap motion-safe:transition-colors" style={{ color: lit ? BLUE : MUTED }}>
        <span>{title}</span>
        {note && <span className="normal-case tracking-normal font-normal truncate">{note}</span>}
      </h4>}
      <div data-prompt-text className={`px-s3 py-s2 rounded-r text-body leading-normal break-words border-l-2 motion-safe:transition-colors ${pre ? 'whitespace-pre-wrap' : ''}`}
        style={{ ...BOX, borderColor: lit ? BLUE : 'transparent' }}>
        {children}
      </div>
    </section>
  );
}

export const fieldText = (v: unknown) => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)?.replace(/,"/g, ', "').replace(/},{/g, '}, {').replace(/":/g, '": ') ?? 'null');

export function DetailAction({ step, open, onToggle, ref }: { step: Step; open: boolean; onToggle: () => void; ref: React.Ref<HTMLButtonElement> }) {
  const info = stepInfo(step);
  return (
    <button ref={ref} type="button" data-detail-action={step} aria-expanded={open} aria-controls={`about-detail-${step}`} onClick={onToggle}
      className={`${PILL.md} gap-s2 bg-white hover:bg-[rgba(35,131,226,0.08)]`} style={{ color: BLUE, borderColor: BLUE }}>
      <Eye size={15} weight="bold" aria-hidden />
      {info.detail}
    </button>
  );
}

type SheetOf = { k: string; title: string; cover: Cover };
export const stepSheet = (n: Step): SheetOf => ({ k: String(n), title: stepInfo(n).sheet ?? '', cover: stepInfo(n).cover });
export const CAVEATS_SHEET: SheetOf = { k: 'caveats', title: 'Caveats', cover: 'whole' };

export function Sheet({ of: { k, title, cover }, side, note, onClose, children }: { of: SheetOf; side: Side; note?: string; onClose: () => void; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const part = cover === 'side';
  const from = part ? { opacity: 0, x: side === 'left' ? -16 : 16 } : { opacity: 0, y: -12 };
  const place = part
    ? `md:top-[52px] md:w-[45%] md:max-h-[calc(100%-68px)] ${side === 'left' ? 'md:left-s4' : 'md:right-s4'}`
    : 'md:top-s4 md:inset-x-s4 md:max-h-[calc(100%-32px)]';
  return (
    <motion.div ref={ref} role="dialog" aria-labelledby={`about-detail-${k}-title`} id={`about-detail-${k}`} data-detail={k} tabIndex={-1}
      initial={from} animate={{ opacity: 1, x: 0, y: 0 }} exit={from} transition={reduce ? { duration: 0 } : { duration: 0.24, ease: EASE_CURVE }}
      className={`z-50 flex flex-col bg-white outline-none rounded-lg md:absolute md:h-fit ${place} max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[80svh] max-md:rounded-b-none`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 8px 28px' }}>
      <div className="flex items-center justify-between gap-s3 h-8 shrink-0 mx-s4 mt-s3 mb-s2">
        <h3 id={`about-detail-${k}-title`} className="flex items-baseline gap-s2 min-w-0 whitespace-nowrap">
          <span className="text-lead font-bold">{title}</span>
          {note && <span data-detail-note className="text-body truncate" style={{ color: MUTED }}>{note}</span>}
        </h3>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}
          className="grid place-items-center size-8 -mr-s2 shrink-0 rounded-full hover:bg-[rgba(55,53,47,0.06)] outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: TEXT }}>
          <X size={16} weight="bold" aria-hidden />
        </button>
      </div>
      <div className="panel-scroll min-h-0 overflow-auto px-s4 pb-s4 [--bar-k:1]">{children}</div>
    </motion.div>
  );
}
