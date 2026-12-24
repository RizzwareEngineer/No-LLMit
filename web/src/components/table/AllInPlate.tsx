
export default function AllInPlate({ narrow = false }: { narrow?: boolean }) {
  return (
    <span data-all-in className={`inline-flex items-center rounded-full ${narrow ? 'px-s1' : 'px-s2'} text-small leading-4 font-bold uppercase tracking-wider whitespace-nowrap text-white bg-ink ring-[1.5px] ring-white`}>
      All-in
    </span>
  );
}
