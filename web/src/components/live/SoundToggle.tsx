'use client';

import { useEffect } from 'react';
import { SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react';
import { isSoundOn, setSoundOn, unlockOnFirstGesture, useSoundOn } from '@/lib/sound';
import { CONTROL, PILL } from '@/lib/controls';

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
