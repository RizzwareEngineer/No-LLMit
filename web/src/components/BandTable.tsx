export default function BandTable({ caption, unit, rows, text }: { caption: string; unit: string; rows: [hand: number, value: number, half: number][]; text: (v: number) => string }) {
  return (
    <div className="sr-only"><table>
      <caption>{caption}</caption>
      <thead>
        <tr>{['Hand', unit, 'Low', 'High'].map(h => <th key={h} scope="col">{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(([n, v, half]) => (
          <tr key={n}><th scope="row">{n}</th>{[v, v - half, v + half].map((x, i) => <td key={i}>{text(x)}</td>)}</tr>
        ))}
      </tbody>
    </table></div>
  );
}
