"use client";

import { useEffect, useSyncExternalStore } from "react";
import { SpeakerHigh, SpeakerSlash } from "@phosphor-icons/react";
import { isSoundOn, setSoundOn, subscribeSound, unlockOnFirstGesture } from "@/lib/sound";
import { isBB, setBB, subscribeAmounts } from "@/lib/amounts";
import { MUTED, TEXT } from "@/lib/stats";
import { SHADOW } from "@/components/Section";
import { ICON, PILL } from "@/lib/controls";

const SOUND_BORDER = "rgba(55, 53, 47, 0.16)";

export default function SoundToggle() {
  const on = useSyncExternalStore(subscribeSound, isSoundOn, () => false);
  useEffect(() => {
    if (!isSoundOn()) return;
    const once = unlockOnFirstGesture();
    return () => {
      window.removeEventListener('pointerdown', once);
      window.removeEventListener('keydown', once);
    };
  }, []);
  const Icon = on ? SpeakerHigh : SpeakerSlash;
  return (
    <button
      type="button"
      onClick={() => setSoundOn(!on)}
      aria-pressed={on}
      data-sound
      title={on ? 'Sound on. Browsers start it after your first click or key press on the page.' : 'Sound off'}
      className={`${PILL.sm} shrink-0 hover:bg-black/5`}
      style={{ color: on ? 'rgb(55, 53, 47)' : MUTED, borderColor: SOUND_BORDER }}
    >
      <Icon size={ICON.sm} weight="bold" aria-hidden />
      Sound
    </button>
  );
}

export function UnitToggle() {
  const bb = useSyncExternalStore(subscribeAmounts, isBB, () => false);
  return (
    <div role="group" aria-label="Amounts in" className="flex items-center h-ctl-sm rounded-ctl text-body" style={{ background: 'rgba(55, 53, 47, 0.06)' }}>
      {([['Chips', false], ['BB', true]] as const).map(([label, on]) => (
        <button
          key={label}
          type="button"
          onClick={() => setBB(on)}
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
