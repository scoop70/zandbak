// CLI: back-up van de instellingen.  npm run backup [-- --list | --label <tekst> | --out <pad>]
import fs from 'node:fs';
import path from 'node:path';
import { ConfigStore } from '../config.js';
import { DEFAULT_CONFIG_PATH } from '../paths.js';

const args = process.argv.slice(2);
const val = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const store = new ConfigStore(val('--config') ? path.resolve(val('--config')!) : DEFAULT_CONFIG_PATH);
store.load();

if (args.includes('--list')) {
  const list = store.listBackups();
  if (!list.length) console.log('Nog geen back-ups.');
  for (const b of list) console.log(`${b.mtime.replace('T', ' ').slice(0, 19)}  ${String(b.size).padStart(6)} B  ${b.name}`);
  console.log(`\nMap: ${store.backupDir()}`);
} else if (val('--out')) {
  const out = path.resolve(val('--out')!);
  fs.copyFileSync(store.file, out);
  console.log(`Configuratie gekopieerd naar ${out}`);
} else {
  const name = store.backup(val('--label') ?? 'cli');
  console.log(name ? `Back-up gemaakt: ${path.join(store.backupDir(), name)}` : 'Geen configuratiebestand gevonden.');
}
