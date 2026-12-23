"use client";

import { useEffect } from "react";
import { SpeakerHigh, SpeakerSlash } from "@phosphor-icons/react";
import { isSoundOn, setSoundOn, unlockOnFirstGesture, useSoundOn } from "@/lib/sound";
import { inBB } from "@/lib/amounts";
import { useStore } from "@/lib/store";
import { MUTED, SHADOW, TEXT } from "@/lib/tokens";
import { ICON, PILL } from "@/lib/controls";

const SOUND_BORDER = "rgba(55, 53, 47, 0.16)";

type Props = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> & { size: number; title?: (on: boolean) => string };

export function SoundButton({ size, title, style, children, ...rest }: Props) {
  const on = useSoundOn();
  const Icon = on ? SpeakerHigh : SpeakerSlash;
  return (
    <button type="button" onClick={() => setSoundOn(!on)} aria-pressed={on} data-sound title={title?.(on)} {...rest} style={{ color: on ? TEXT : MUTED, ...style }}>
      <Icon size={size} weight="bold" aria-hidden />
      {children}
    </button>
  );
}

export default function SoundToggle() {
  return (
    <SoundButton size={ICON.sm} className={`${PILL.sm} shrink-0 hover:bg-black/5`} style={{ borderColor: SOUND_BORDER }}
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
    <div role="group" aria-label="Amounts in" className="flex items-center h-ctl-sm rounded-ctl text-body" style={{ background: 'rgba(55, 53, 47, 0.06)' }}>
      {([['Chips', false], ['BB', true]] as const).map(([label, on]) => (
        <button
          key={label}
          type="button"
          onClick={() => inBB.set(on)}
          aria-pressed={bb === on}
          title={on ? 'Amounts in big blinds' : 'Amounts in chips'}
          className="h-ctl-sm rounded-ctl px-s2 font-semibold"
          style={bb === on ? { background: 'white', color: TEXT, boxShadow: SHADOW } : { color: MUTED }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
