import { Warning } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';
import NameForm from '@/components/NameForm';
import { CARD, type Glide, Glides, type Look, fadesIn } from '@/components/profiles/look';
import type { Figure } from '@/components/profiles/rows';
import { modelButton } from '@/lib/modelView';
import { DASH, MIN_HANDS, type ModelStats, ciTitle, netColor } from '@/lib/stats';
import { MUTED, TEXT, TIP_SHADOW } from '@/lib/tokens';

const NAME = 'flex items-center gap-s2 min-w-0';
const Name = ({ name, look }: { name: string; look: Look }) => (
  <><LLMLogo model={name} size={16} /><span translate="no" className={`truncate ${look.nameFit}`}>{look.shortens ? <NameForm name={name} /> : name}</span></>
);
const PlainName = (props: { name: string; look: Look }) => <span className={NAME} style={{ color: TEXT }} title={props.name}><Name {...props} /></span>;

function NameButton({ m }: { m: ModelStats }) {
  return (
    <button {...modelButton(m.name)} className={`${NAME} w-full text-left cursor-pointer hover:underline`} style={{ color: TEXT }} title={m.name}>
      <Name name={m.name} look={CARD} />
      {m.hands < MIN_HANDS && <Warning size={14} weight="bold" className="shrink-0 @max-md:hidden" style={{ color: 'rgb(140, 95, 20)' }} aria-label={`Fewer than ${MIN_HANDS} hands`} />}
    </button>
  );
}

function WinRate({ m, text }: { m: ModelStats; text: string }) {
  const range = ciTitle(m);
  return (
    <span className="group/ci relative inline-block" style={{ color: netColor(m.bb100) }}>
      {text}
      {range && <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-s1 [tr:last-child_&]:top-auto [tr:last-child_&]:bottom-full [tr:last-child_&]:mt-0 [tr:last-child_&]:mb-s1 hidden whitespace-nowrap rounded bg-white px-s2 py-s1 text-body font-normal group-hover/ci:block" style={{ color: TEXT, boxShadow: TIP_SHADOW }}>{range}</span>}
    </span>
  );
}

function ExtremeMark({ extreme }: { extreme: NonNullable<Figure['extreme']> }) {
  const [title, sign] = extreme === 'highest' ? ['Highest', '▲'] : ['Lowest', '▼'];
  return <span className="mr-s1 text-body @max-md:hidden" style={{ color: MUTED }} title={title} aria-label={extreme}>{sign}</span>;
}

const nameCell = (look: Look) => `${look.cell} ${look.name} w-px whitespace-nowrap text-left`;
const figureCell = (look: Look, column: Figure['column']) => `${look.cell} ${look.figure} ${fadesIn(look, column) ? 'add-in add-moves' : ''} text-right`;

export function DashRow({ name, look }: { name: string; look: Look }) {
  return (
    <tr className={look.row}>
      <th scope="row" className={nameCell(look)}><PlainName name={name} look={look} /></th>
      {look.columns.map(c => <td key={c.key} className={figureCell(look, c)} style={{ color: MUTED }}>{DASH}</td>)}
    </tr>
  );
}

const pickable = (picked: boolean, onPick: () => void): React.HTMLAttributes<HTMLTableRowElement> => ({
  tabIndex: 0,
  'aria-selected': picked,
  onClick: e => { if (!(e.target as Element).closest('a, button')) onPick(); },
  onKeyDown: e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== e.currentTarget) return;
    e.preventDefault();
    onPick();
  },
});

export default function ModelRow({ m, figures, look, glide, picks, onPick }: { m: ModelStats; figures: Figure[]; look: Look; glide: Glide; picks: ReadonlySet<string>; onPick: (name: string) => void }) {
  const inCard = look === CARD, picked = picks.has(m.name);
  return (
    <tr
      className={`lift relative hover:z-10 ${look.row} ${inCard ? 'cursor-pointer' : ''}`}
      {...(inCard && pickable(picked, () => onPick(m.name)))}
      style={{ opacity: picks.size && !picked ? 0.35 : 1, background: picked ? 'rgba(35, 131, 226, 0.08)' : undefined }}
    >
      <th scope="row" className={nameCell(look)}>
        <Glides {...glide}>{inCard ? <NameButton m={m} /> : <PlainName name={m.name} look={look} />}</Glides>
      </th>
      {figures.map(({ column, text, shade, extreme }) => (
        <td key={column.key} className={`${figureCell(look, column)} relative whitespace-nowrap`} style={{ background: shade }}>
          <Glides {...glide}>
            {extreme && <ExtremeMark extreme={extreme} />}
            {column.key === 'bb100' ? <WinRate m={m} text={text} /> : text}
          </Glides>
        </td>
      ))}
    </tr>
  );
}
