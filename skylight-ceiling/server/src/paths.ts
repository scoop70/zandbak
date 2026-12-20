import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

// server/src/paths.ts en dist/server/paths.js liggen allebei twee niveaus onder de projectmap.
const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = process.env.SKYLIGHT_HOME ? path.resolve(process.env.SKYLIGHT_HOME) : path.resolve(here, '../..');
export const DATA_DIR = path.join(APP_ROOT, 'server', 'data');
export const CLIENT_DIST = path.join(APP_ROOT, 'dist', 'client');
export const STATE_DIR = process.env.SKYLIGHT_STATE_DIR ? path.resolve(process.env.SKYLIGHT_STATE_DIR) : path.join(APP_ROOT, 'var');
export const CACHE_DIR = path.join(STATE_DIR, 'cache');
export const DEFAULT_CONFIG_PATH = process.env.SKYLIGHT_CONFIG ? path.resolve(process.env.SKYLIGHT_CONFIG) : path.join(APP_ROOT, 'config', 'skylight.json');

/** Maak een pad uit de configuratie absoluut t.o.v. de projectmap. */
export function resolveAppPath(p: string): string {
  return path.isAbsolute(p) ? p : path.join(APP_ROOT, p);
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export const VERSION: string = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
})();
