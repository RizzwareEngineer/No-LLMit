'use client';

import { useSyncExternalStore } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { ArrowDown } from '@phosphor-icons/react';
import { CONTROL } from '@/lib/controls';
import { CARD, CARD_SHADOW, HEADER, NEXT_BUTTON, NEXT_STYLE, PILL_MIN, StatsZoom, TITLE, pageBy } from '@/components/Section';
import { useRememberedBox } from '@/lib/boxes';
import { noSub } from '@/lib/layout';
import { TEXT } from '@/lib/tokens';
import { ASIDE, BLOCK, WIDE, WIDE_VARS } from '@/components/stats/block';

const useNativeTimeline = () =>
  useSyncExternalStore(noSub, () => CSS.supports('animation-timeline: view()') && CSS.supports('timeline-scope: --a'), () => true);

export function Recede({
  by,
  timeline,
  ref,
  className,
  scrolls = false,
  children,
}: {
  by?: React.RefObject<HTMLElement | null>;
  timeline?: string;
  ref?: React.Ref<HTMLDivElement>;
  className: string;
  scrolls?: boolean;
  children: React.ReactNode;
}) {
  const native = useNativeTimeline();
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: by, offset: ['start end', 'start start'] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.94]);
  const dim = useTransform(scrollYProgress, [0, 1], [0, 0.14]);
  const hide = useTransform(scrollYProgress, [0, 1], [1, 0]);
  const fallback = !!by && !native && !reduce;
  return (
    <motion.div
      ref={ref}
      layoutScroll={scrolls}
      className={`${className} ${by && native ? 'recede' : ''} origin-center`}
      style={{ ['--recede-by' as string]: timeline, scale: fallback ? scale : undefined, ['--dim' as string]: fallback ? dim : undefined, opacity: by && !native ? hide : undefined }}
    >
      {children}
    </motion.div>
  );
}

export function Card({
  id,
  title,
  aside,
  by,
  timeline,
  ref,
  z,
  blank = false,
  both = false,
  head,
  children,
}: {
  id: string;
  title: React.ReactNode;
  aside?: React.ReactNode;
  head?: React.ReactNode;
  by?: React.RefObject<HTMLElement | null>;
  timeline?: string;
  ref?: React.Ref<HTMLElement>;
  z: string;
  blank?: boolean;
  both?: boolean;
  children: React.ReactNode;
}) {
  const [chrome, size, attrs] = useRememberedBox<HTMLDivElement>(id, !blank, 'h');
  return (
    <section ref={ref} id={id} tabIndex={-1} aria-label={typeof title === 'string' ? `${title} card` : undefined} aria-labelledby={typeof title === 'string' ? undefined : `${id}-title`} className={`sticky top-0 h-svh outline-none ${z}`}>
      <Recede by={by} timeline={timeline} className="h-full">
        <div className={`@container ${BLOCK} ${WIDE}`} style={WIDE_VARS}>
          <StatsZoom>
          {head}
          <div className="relative h-full md:h-(--block-h)">
          <div ref={chrome} {...attrs} className={`${CARD} absolute inset-x-0 inset-y-0 mx-auto mb-auto max-h-full ${blank ? '[&>*]:invisible' : ''}`} style={{ boxShadow: CARD_SHADOW, ...size }}>
            <div className={HEADER}>
              <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
              {aside && <div className={`${ASIDE} added`}>{aside}</div>}
            </div>
            <motion.div layoutScroll className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 ${both ? 'overflow-auto' : 'overflow-y-auto overflow-x-hidden'}`}>{children}</motion.div>
          </div>
          </div>
          </StatsZoom>
          <AboutCue />
        </div>
      </Recede>
    </section>
  );
}

export function AboutCue() {
  return (
    <div className="shrink-0 flex justify-center mt-[calc(var(--cue-gap)*var(--k,1)/var(--sz,1))] max-md:mt-s3">
      <button onClick={() => pageBy(1)} data-pill data-about-next className={`${NEXT_BUTTON} ${PILL_MIN} md:[zoom:calc(var(--k,1)/var(--sz,1))]`} style={NEXT_STYLE}>
        About <ArrowDown size={CONTROL.lg.icon} weight="bold" aria-hidden />
      </button>
    </div>
  );
}
