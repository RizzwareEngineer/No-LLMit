import type { Metadata } from 'next';
import { WordmarkText } from '@/components/LogoDraft';
import { LOGO_OPTIONS, type LogoOption } from '@/lib/logoDrafts';
import { TAGLINE } from '@/lib/copy';
import { MUTED, TEXT } from '@/lib/tokens';

export const metadata: Metadata = { title: 'No-LLMit logo drafts', robots: { index: false, follow: false } };

const FELT = '#0f7b6c';
const INK = '#37352f';
const TAB_SIZES = [16, 32, 64] as const;
const CARDS = ['A', 'K', 'Q', 'J', '10'];

function TweetCard({ option }: { option: LogoOption }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-white" style={{ width: 600, height: 315, borderColor: 'rgba(55, 53, 47, 0.16)' }}>
      <div style={{ height: 12, background: FELT }} />
      <div className="flex flex-1 flex-col justify-center" style={{ padding: '0 48px' }}>
        <div className="flex items-center" style={{ gap: 16, fontSize: 66, lineHeight: 1.2, letterSpacing: -2, color: INK }}>
          {option.headerIcon && <img src={option.headerIcon} alt="" width={60} height={60} className="shrink-0" />}
          <WordmarkText kind={option.wordmark} boldWeight={800} />
        </div>
        <div style={{ fontSize: 28, color: INK, marginTop: 6 }}>{TAGLINE}</div>
        <div className="flex" style={{ gap: 10, marginTop: 28 }}>
          {CARDS.map(card => (
            <div key={card} className="flex items-center justify-center font-bold"
              style={{ width: 48, height: 66, borderRadius: 5, border: `1.5px solid ${FELT}`, fontSize: 20, color: INK }}>
              {card}
              <img src="/logo-drafts/spade.svg" width={20} height={20} alt="" />
            </div>
          ))}
        </div>
      </div>
      <div style={{ height: 12, background: FELT }} />
    </div>
  );
}

export default function LogoCard() {
  return (
    <main className="w-full bg-white px-s4 py-s8" style={{ color: TEXT }}>
      <div className="mx-auto flex max-w-[600px] flex-col gap-s12">
        <header className="flex flex-col gap-s1">
          <h1 className="text-title font-bold">Logo drafts</h1>
          <p className="text-body" style={{ color: MUTED }}>Each option: tab icon at 16, 32 and 64 px, then the link card at half size.</p>
          <p className="text-body" style={{ color: MUTED }}>Add ?logo=a1 (or a2, b, c, d, e) to the home page to see it in the header.</p>
        </header>
        {LOGO_OPTIONS.map(option => (
          <section key={option.id} className="flex flex-col gap-s4">
            <h2 className="text-lead font-semibold">
              <a href={`/?logo=${option.id}`} className="hover:underline">{option.id}</a>
              <span className="font-normal" style={{ color: MUTED }}> {option.name}</span>
            </h2>
            <div className="flex items-end gap-s6">
              {TAB_SIZES.map(size => (
                <div key={size} className="flex flex-col items-center gap-s1">
                  <img src={option.icon} alt="" width={size} height={size} />
                  <span className="text-small" style={{ color: MUTED }}>{size}px</span>
                </div>
              ))}
            </div>
            <div className="max-w-full overflow-x-auto">
              <TweetCard option={option} />
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
