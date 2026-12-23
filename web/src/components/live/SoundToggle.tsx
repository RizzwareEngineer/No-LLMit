"use client";

import { useEffect } from "react";
import { SpeakerHigh, SpeakerSlash } from "@phosphor-icons/react";
import { isSoundOn, setSoundOn, unlockOnFirstGesture, useSoundOn } from "@/lib/sound";
import { inBB } from "@/lib/amounts";
import { useStore } from "@/lib/store";
import { CONTROL, PILL } from "@/lib/controls";

type Props = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> & { size: number; title?: (on: boolean) => string };

export function SoundButton({ size, title, className, children, ...rest }: Props) {
  const on = useSoundOn();
  const Icon = on ? SpeakerHigh : SpeakerSlash;
  return (
    <button type="button" onClick={() => setSoundOn(!on)} aria-pressed={on} data-sound title={title?.(on)} {...rest} className={`${className} ${on ? 'text-ink' : 'text-muted'}`}>
      <Icon size={size} weight="bold" aria-hidden />
      {children}
    </button>
  );
}

export default function SoundToggle() {
  return (
    <SoundButton size={CONTROL.sm.icon} className={`${PILL.sm} shrink-0 hover:bg-black/5 border-rule`}
      title={on => (on ? 'Sound on. Browsers start it after your first click or key press on the page.' : 'Sound off')}>
      Sound
    </SoundButton>
  );
}

export function useSoundUnlock() {
  useEffect(() => (isSoundOn() ? unlockOnFirstGesture() : undefined), []);
}

export function UnitToggle() {
  const bb = useStore(inBB, false);
  return (
    <div role="group" aria-label="Amounts in" className="flex items-center h-ctl-sm rounded-ctl text-body bg-ink/6">
      {([['Chips', false], ['BB', true]] as const).map(([label, on]) => (
        <button
          key={label}
          type="button"
          onClick={() => inBB.set(on)}
          aria-pressed={bb === on}
          title={on ? 'Amounts in big blinds' : 'Amounts in chips'}
          className={`h-ctl-sm rounded-ctl px-s2 font-semibold ${bb === on ? 'bg-white text-ink shadow-panel!' : 'text-muted'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
