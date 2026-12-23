import { X } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';

export default function SheetHead({ name, model, onClose }: { name: string | null; model?: string; onClose: () => void }) {
  return (
    <>
      <div className="-mt-s2"><div aria-hidden data-grab className="md:hidden mx-auto mb-s2 h-1 w-10 rounded-full bg-edge" /></div>
      <div className="flex items-start gap-s3">
        {name && <LLMLogo model={name} size={36} />}
        <div className="flex-1 min-w-0">
          <h2 id="drawer-title" className="text-title font-bold leading-tight text-ink">
            {name}
          </h2>
          {model !== undefined && <p className="text-body truncate text-muted">{model}</p>}
        </div>
        <button onClick={onClose} aria-label="Close" className="grid place-items-center size-ctl -m-s1 rounded-full hover:bg-ink/6">
          <X size={18} aria-hidden />
        </button>
      </div>
    </>
  );
}
