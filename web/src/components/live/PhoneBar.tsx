'use client';

import { useRef } from 'react';
import LiveDot from './LiveDot';
import { type Status, watchingText } from './status';
import { SoundButton } from './SoundToggle';
import UnitToggle from './UnitToggle';
import { useFillIn } from '@/lib/boxes';
import { grouped } from '@/lib/format';

const TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[11px] [&_button]:after:content-['']";

export default function PhoneBar({ blank, status: { live, watching }, handNumber }: { blank: boolean; status: Status; handNumber: number }) {
  const row = useRef<HTMLDivElement>(null);
  useFillIn(row, !blank);
  const seen = watching === undefined ? undefined : watchingText(watching);
  return (
    <div data-phone-bar className="md:hidden fixed top-0 inset-x-0 z-40 border-b border-line bg-white pt-[env(safe-area-inset-top)]">
      <div ref={row} className={`h-bar px-s3 flex items-center gap-s3 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''} text-ink`}>
        <span data-brand className="font-bold">No-LLMit</span>
        <span data-watching className="flex items-center gap-s2 tabular-nums" title={seen} aria-label={[live ? 'Live' : 'Not live', seen].filter(Boolean).join(', ')} role="status">
          <LiveDot live={live} className="w-2 h-2" />
          {watching !== undefined && <span aria-hidden>{grouped(watching)}<span className="max-[374px]:hidden"> watching</span></span>}
        </span>
        {handNumber > 0 && <span className="tabular-nums max-[359px]:hidden text-muted"><span className="max-[429px]:hidden">Hand </span>#{handNumber}</span>}
        <div className="ml-auto shrink-0 flex items-center gap-s1">
          <span className={TAP}><UnitToggle /></span>
          <SoundButton size={18} aria-label="Sound" className="flex items-center justify-center w-11 h-11 -mr-s2" />
        </div>
      </div>
    </div>
  );
}
