export default function BandTable({ title, band, unit, rows, text }: { title: string; band: boolean; unit: string; rows: [hand: number, value: number, half: number][]; text: (v: number) => string }) {
  return (
    <div className="sr-only"><table>
      <caption>{band ? `${title} with 95% band` : title}</caption>
      <thead>
        <tr>{['Hand', unit, ...(band ? ['Low', 'High'] : [])].map(h => <th key={h} scope="col">{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(([n, v, half]) => (
          <tr key={n}><th scope="row">{n}</th>{[v, ...(band ? [v - half, v + half] : [])].map((x, i) => <td key={i}>{text(x)}</td>)}</tr>
        ))}
      </tbody>
    </table></div>
  );
}
