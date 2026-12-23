import Card from "@/components/Card";
import { CARD_CLASS } from "@/lib/sizes";
import type { ButtonDetermination } from "@/lib/stream";

export default function ButtonDraw({ draw, rises, size }: { draw: ButtonDetermination; rises: (card: string) => boolean; size: 'phone' | 'desk' }) {
  return (
    <div className="flex flex-col items-center gap-s2">
      <div className="flex gap-s1 justify-center">
        {draw.cards.map(({ card, playerName }, i) => (
          <div key={i} className="flex flex-col items-center gap-s1">
            <Card value={card} className={CARD_CLASS[size]} rise={rises(card)} />
            <span data-lod-text className="text-small text-gray-600 truncate max-w-[40px]">{playerName.split(' ')[0]}</span>
          </div>
        ))}
      </div>
      {draw.isComplete && draw.winnerName && (
        <div data-lod-text className="bg-amber-100 border border-amber-500 px-s3 py-s1 rounded animate-pulse">
          <span className="text-amber-700 font-bold text-small leading-4">
            🎯 {draw.winnerName} gets the button!
          </span>
        </div>
      )}
    </div>
  );
}
