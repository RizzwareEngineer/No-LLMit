import { TEXT } from "@/lib/tokens";

export default function AllInPlate({ narrow = false }: { narrow?: boolean }) {
  return (
    <span data-all-in className={`inline-flex items-center rounded-full ${narrow ? 'px-s1' : 'px-s2'} text-small leading-4 font-bold uppercase tracking-wider whitespace-nowrap text-white`}
      style={{ background: TEXT, boxShadow: '0 0 0 1.5px white' }}>
      All-in
    </span>
  );
}
