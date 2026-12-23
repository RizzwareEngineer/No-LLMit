
export default function LiveDot({ live, className }: { live: boolean; className: string }) {
  return <span aria-hidden className={`inline-block rounded-full ${className} ${live ? 'bg-live' : 'bg-muted'}`} />;
}
