import { X } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';
import { MUTED, TEXT } from '@/lib/tokens';

export default function SheetHead({ name, model, onClose }: { name: string | null; model?: string; onClose: () => void }) {
  return (
    <>
      <div className="-mt-s2"><div aria-hidden data-grab className="md:hidden mx-auto mb-s2 h-1 w-10 rounded-full" style={{ background: 'rgba(55, 53, 47, 0.2)' }} /></div>
      <div className="flex items-start gap-s3">
        {name && <LLMLogo model={name} size={36} />}
        <div className="flex-1 min-w-0">
          <h2 id="drawer-title" className="text-title font-bold leading-tight" style={{ color: TEXT }}>
            {name}
          </h2>
          {model !== undefined && <p className="text-body truncate" style={{ color: MUTED }}>{model}</p>}
        </div>
        <button onClick={onClose} aria-label="Close" className="grid place-items-center size-ctl -m-s1 rounded-full hover:bg-[rgba(55,53,47,0.06)]">
          <X size={18} aria-hidden />
        </button>
      </div>
    </>
  );
}
