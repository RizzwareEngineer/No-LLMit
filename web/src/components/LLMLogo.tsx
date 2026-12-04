'use client';

import { logoFile } from '@/lib/families';

interface LLMLogoProps {
  model: string;
  size?: number;
  lodGrow?: boolean;
}

export default function LLMLogo({ model, size = 28, lodGrow = false }: LLMLogoProps) {
  const logo = logoFile(model);
  const box = { width: size, height: size, minWidth: size, minHeight: size };

  if (logo) {
    return (
      <div
        data-lod-logo={lodGrow ? '' : undefined}
        className="bg-white border border-neutral-200 rounded-sm flex items-center justify-center shrink-0"
        style={box}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt={`${model} logo`} width={size * 0.68} height={size * 0.68} />
      </div>
    );
  }

  return (
    <div
      data-lod-logo={lodGrow ? '' : undefined}
      className="bg-neutral-800/20 text-neutral-700 border border-neutral-600/50 rounded-sm flex items-center justify-center shrink-0 font-bold text-small"
      style={box}
    >
      {model.slice(0, 2).toUpperCase()}
    </div>
  );
}
