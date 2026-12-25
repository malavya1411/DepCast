// Usage: node collect.mjs packages.txt   (one package name per line)
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';

const names = (await readFile(process.argv[2], 'utf8')).split('\n').map(s => s.trim()).filter(Boolean);
await mkdir('raw', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const name of names) {
  const file = `raw/${encodeURIComponent(name)}.json`;
  if (await access(file).then(() => true, () => false)) continue; // resume safely
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`).catch(() => null);
    if (res?.ok) { await writeFile(file, await res.text()); break; }
    if (res?.status === 404) { console.log('missing:', name); break; }
    if (attempt === 4) console.log('failed:', name, res?.status);
    await sleep(2000 * attempt);
  }
  await sleep(200); // be polite
}
