import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Box = { x: number; y: number; width: number; height: number };
type Part = { box: Box | null; visible: boolean };
type Screen = { name: string; picture: string; parts: Record<string, Part> };
type Change = { part: string; field: string; base: unknown; head: unknown };

const [base, head, out] = process.argv.slice(2).map(p => path.resolve(p));
const FIELDS = ['x', 'y', 'width', 'height', 'visible'] as const;

const screensIn = (dir: string): Screen[] => {
  const file = path.join(dir, 'measurements.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { screens: Screen[] }).screens : [];
};
const bytes = (dir: string, s: Screen | undefined) => (s && existsSync(path.join(dir, s.picture)) ? readFileSync(path.join(dir, s.picture)) : null);
const field = (p: Part | undefined, f: (typeof FIELDS)[number]) => (p === undefined ? null : f === 'visible' ? p.visible : p.box?.[f] ?? null);

const was = screensIn(base), now = screensIn(head);
const names = [...new Set([...now, ...was].map(s => s.name))];
const screens = names.flatMap(name => {
  const b = was.find(s => s.name === name), h = now.find(s => s.name === name);
  const pb = bytes(base, b), ph = bytes(head, h);
  const picture_differs = !pb || !ph || !pb.equals(ph);
  const measurements: Change[] = b && h ? [] : [{ part: 'screen', field: 'present', base: !!b, head: !!h }];
  for (const part of new Set([...Object.keys(h?.parts ?? {}), ...Object.keys(b?.parts ?? {})])) {
    for (const f of FIELDS) {
      const old = field(b?.parts[part], f), fresh = field(h?.parts[part], f);
      if (old !== fresh) measurements.push({ part, field: f, base: old, head: fresh });
    }
  }
  return picture_differs || measurements.length ? [{ name, picture_differs, measurements }] : [];
});

const identical = names.length > 0 && screens.length === 0;
writeFileSync(out, JSON.stringify({ identical, screens }, null, 2) + '\n');
if (identical) console.log('identical');
else if (!names.length) console.log('no screens in either folder');
for (const s of screens) {
  console.log(`${s.name}: picture ${s.picture_differs ? 'differs' : 'same'}`);
  for (const m of s.measurements) console.log(`  ${m.part} ${m.field}: ${JSON.stringify(m.base)} -> ${JSON.stringify(m.head)}`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const list = screens.map(s => `- ${s.name}: picture ${s.picture_differs ? 'differs' : 'same'}, ${s.measurements.length} measurements differ`).join('\n');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, identical ? '## Proof: identical\n' : `## Proof: ${screens.length} of ${names.length} screens differ\n\n${list}\n`);
}
