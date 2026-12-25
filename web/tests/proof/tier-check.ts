import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const { canChangeScreen, pathsIn, tier } = (await import(new URL('../../src/lib/tier.ts', import.meta.url).href)) as typeof import('../../src/lib/tier');
const [changedFile, diffFile] = process.argv.slice(2);
const changed = pathsIn(readFileSync(changedFile, 'utf8'));
const diff = diffFile && existsSync(diffFile) ? (JSON.parse(readFileSync(diffFile, 'utf8')) as { identical: boolean; screens: { name: string }[] }) : null;
const { name, paths } = tier(changed, diff?.identical ?? false);
const reason = name === 'groundbreaking' ? paths.map(p => (/\p{Cc}/u.test(p) ? JSON.stringify(p) : p)).join(', ') : !canChangeScreen(changed) ? 'no screen can change' : !diff ? 'the proof did not finish' : name === 'visible' ? `screens differ: ${diff.screens.map(s => s.name).join(', ')}` : 'the proof is identical';
console.log(`Tier: ${name}\nReason: ${reason}`);
console.log(`::notice title=tier::Tier: ${name}. ${reason}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Tier: ${name}\n\n${reason}\n`);
