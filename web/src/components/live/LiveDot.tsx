import { MUTED } from '@/lib/tokens';

export default function LiveDot({ live, className }: { live: boolean; className: string }) {
  return <span aria-hidden className={`inline-block rounded-full ${className}`} style={{ background: live ? 'rgb(220, 38, 38)' : MUTED }} />;
}
