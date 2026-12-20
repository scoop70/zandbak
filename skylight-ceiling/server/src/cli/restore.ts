// CLI: instellingen herstellen.  npm run restore -- <back-upnaam | pad/naar/bestand.json>
// Zonder argument wordt de lijst met back-ups getoond. Herstart Skylight daarna (of herstel via /control, dat werkt live).
import fs from 'node:fs';
import path from 'node:path';
import { ConfigStore } from '../config.js';
import { DEFAULT_CONFIG_PATH } from '../paths.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const store = new ConfigStore(DEFAULT_CONFIG_PATH);
store.load();
const target = args[0];
if (!target) {
  console.log('Gebruik: npm run restore -- <naam-uit-lijst | pad/naar/config.json>\n');
  for (const b of store.listBackups()) console.log(`  ${b.name}`);
  process.exit(0);
}
try {
  if (store.backupPath(target)) {
    const r = store.restore(target);
    r.warnings.forEach((w) => console.warn('waarschuwing:', w));
  } else if (fs.existsSync(target)) {
    const r = store.replace(JSON.parse(fs.readFileSync(path.resolve(target), 'utf8')), 'import');
    r.warnings.forEach((w) => console.warn('waarschuwing:', w));
  } else throw new Error(`'${target}' niet gevonden`);
  console.log(`Hersteld naar ${store.file}. De vorige versie is als back-up bewaard. Herstart Skylight om de wijziging te laden.`);
} catch (e) {
  console.error(`Herstel mislukt: ${(e as Error).message}`);
  process.exit(1);
}
