'use client';

import { useEffect } from 'react';
import type { CSSProperties } from 'react';
import { LOGO_OPTIONS, LOGO_SCRIPT, LOGO_STYLE, moveWordmarkToActiveLogo, type Wordmark } from '@/lib/logoDrafts';
import { TEXT, WIN } from '@/lib/tokens';

export function WordmarkText({ kind, boldWeight = 700, style, ...rest }: { kind: Wordmark; boldWeight?: number; style?: CSSProperties; 'data-wordmark-draft'?: boolean }) {
  if (kind === 'plain') return <span {...rest} style={{ fontWeight: boldWeight, ...style }}>No-LLMit</span>;
  return (
    <span {...rest} style={{ fontWeight: 400, ...style }}>
      No-<span style={{ fontWeight: 800, color: kind === 'pun-green' ? WIN : undefined }}>LLM</span>it
    </span>
  );
}

export default function LogoDraft() {
  useEffect(moveWordmarkToActiveLogo, []);
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: LOGO_SCRIPT }} />
      <style dangerouslySetInnerHTML={{ __html: LOGO_STYLE }} />
      <h1 data-logo-opt="default" data-wordmark className="text-display leading-none font-bold" style={{ color: TEXT }}>No-LLMit</h1>
      {LOGO_OPTIONS.map(o => (
        <h1 key={o.id} data-logo-opt={o.id} className="text-display leading-none items-center gap-s2" style={{ color: TEXT }}>
          {o.headerIcon && <img src={o.headerIcon} alt="" width={26} height={26} className="size-[26px] shrink-0" />}
          <WordmarkText kind={o.wordmark} data-wordmark-draft />
        </h1>
      ))}
    </>
  );
}
