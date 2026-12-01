"use client";

import { useEffect, useSyncExternalStore } from "react";
import { SpeakerHigh, SpeakerSlash } from "@phosphor-icons/react";
import { isSoundOn, setSoundOn, subscribeSound, unlockOnFirstGesture } from "@/lib/sound";
import { isBB, setBB, setBigBlind, subscribeAmounts } from "@/lib/amounts";
import { MUTED, TEXT } from "@/lib/stats";
import { SHADOW } from "@/components/Section";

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
      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-body hover:bg-black/5"
      style={{ color: on ? 'rgb(55, 53, 47)' : MUTED }}
    >
      <Icon size={14} weight="bold" aria-hidden />
      Sound
    </button>
  );
}

export function UnitToggle({ bigBlind }: { bigBlind: number }) {
  const bb = useSyncExternalStore(subscribeAmounts, isBB, () => false);
  useEffect(() => setBigBlind(bigBlind), [bigBlind]);
  return (
    <div role="group" aria-label="Amounts in" className="flex items-center rounded text-body" style={{ background: 'rgba(55, 53, 47, 0.06)' }}>
      {([['Chips', false], ['BB', true]] as const).map(([label, on]) => (
        <button
          key={label}
          type="button"
          onClick={() => setBB(on)}
          aria-pressed={bb === on}
          title={on ? 'Amounts in big blinds' : 'Amounts in chips'}
          className="rounded px-1.5 py-0.5 font-medium"
          style={bb === on ? { background: 'white', color: TEXT, boxShadow: SHADOW } : { color: MUTED }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
