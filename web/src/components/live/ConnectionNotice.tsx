import { CircleNotch } from '@phosphor-icons/react';

export default function ConnectionNotice({ gaveUp, retry }: { gaveUp: boolean; retry: () => void }) {
  return (
    <div role="status" className="fixed bottom-0 left-0 right-0 px-s4 py-s2 flex items-center justify-center gap-s4 z-50" style={{ bottom: 'var(--tab-h)', background: 'rgb(203, 145, 47)', color: 'rgb(30, 28, 24)' }}>
      <div className="flex items-center gap-s2">
        {!gaveUp && <CircleNotch size={14} className="animate-spin" aria-hidden />}
        <span className="text-body leading-5 font-semibold">{gaveUp ? "Can't reach the game server." : 'Connecting to the game server…'}</span>
      </div>
      {gaveUp && (
        <button onClick={retry} className="text-small leading-4 bg-white/40 hover:bg-white/60 px-s3 py-s1 max-md:min-h-11 max-md:min-w-11 rounded font-bold">
          Retry
        </button>
      )}
    </div>
  );
}
