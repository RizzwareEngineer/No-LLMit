import { MUTED } from '@/lib/tokens';

export type SheetRow = { key: string; name: React.ReactNode; figures: string[]; result: string; color: string };

export default function SheetTable({ caption, columns, rows, empty }: { caption: string; columns: string[]; rows: SheetRow[]; empty: string }) {
  if (!rows.length) return <p className="text-body" style={{ color: MUTED }}>{empty}</p>;
  return (
    <table className="w-full text-body tabular-nums">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-notion" style={{ color: MUTED }}>
          {columns.map((column, i) => <th key={column} scope="col" className={`${i ? 'text-right' : 'text-left'} font-semibold p-s2`}>{column}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-black/10">
        {rows.map(({ key, name, figures, result, color }) => (
          <tr key={key} className="lift">
            <th scope="row" className="text-left font-semibold p-s2">{name}</th>
            {figures.map((figure, i) => <td key={i} className="text-right p-s2">{figure}</td>)}
            <td className="text-right p-s2 font-bold" style={{ color }}>{result}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
