import { CaretDown, CaretUp, CaretUpDown } from '@phosphor-icons/react';
import type { Column } from '@/components/profiles/columns';
import { Glides } from '@/components/profiles/look';
import { InfoButton, Tip, useTip } from '@/components/ui';
import { GLIDE } from '@/lib/glide';
import { type ProfileSort, ariaSortOf } from '@/lib/sorting';
import { STAT_DEFINITIONS } from '@/lib/stats';
import { MUTED, TEXT } from '@/lib/tokens';

function inTwoLines(label: string) {
  const words = label.split(' '), above = words.length > 1 ? Math.ceil(words.length / 2) : 0;
  return [words.slice(0, above).join(' '), words.slice(above).join(' ')];
}

function SortMark({ way }: { way: ReturnType<typeof ariaSortOf> }) {
  const mark = { size: 12, 'aria-hidden': true } as const, place = 'inline ml-s1 align-[-1px]';
  if (way === 'none') return <CaretUpDown {...mark} className={`${place} opacity-40`} />;
  return way === 'descending' ? <CaretDown {...mark} className={place} weight="bold" /> : <CaretUp {...mark} className={place} weight="bold" />;
}

export default function HeaderCell({ column, sort, onSort, className }: { column: Column; sort: ProfileSort; onSort?: () => void; className: string }) {
  const tip = useTip(), way = ariaSortOf(sort, column.key, !!onSort);
  const [above, below] = inTwoLines(column.label);
  return (
    <th
      scope="col"
      aria-sort={way}
      className={`${className} font-semibold text-right align-bottom leading-tight max-md:whitespace-nowrap`}
      style={{ color: sort.key === column.key ? TEXT : MUTED }}
      {...(onSort && tip.hover)}
    >
      <Glides at={String(!onSort)} move={GLIDE}>
        {onSort ? <>
          <button onClick={onSort} className="hover:underline text-right">
            {above && <><span className="whitespace-nowrap">{above}</span>{' '}</>}
            <span className="whitespace-nowrap">{below}<SortMark way={way} /></span>
          </button>{' '}
          <InfoButton tip={tip} label={`What ${column.label} means`} />
        </> : column.label}
      </Glides>
      {onSort && <Tip tip={tip} className="right-0 top-full mt-s1 w-56 whitespace-normal">{STAT_DEFINITIONS[column.key]}</Tip>}
    </th>
  );
}
