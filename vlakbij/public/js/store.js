// Vlakbij – opslag in de browser: cache met verlooptijd en "al gezien"-lijst.

const PREFIX = 'vlakbij:';

export function cacheGet(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { v, exp } = JSON.parse(raw);
    if (Date.now() > exp) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

export function cacheSet(key, value, ttlMs) {
  const write = () => localStorage.setItem(PREFIX + key, JSON.stringify({ v: value, exp: Date.now() + ttlMs }));
  try {
    write();
  } catch {
    // Opslag vol: oude cache-items opruimen en nog één keer proberen.
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith(PREFIX + 'c:'))
        .forEach((k) => localStorage.removeItem(k));
      write();
    } catch {
      /* dan maar zonder cache */
    }
  }
}

export async function cached(key, ttlMs, fn) {
  const hit = cacheGet('c:' + key);
  if (hit != null) return hit;
  const v = await fn();
  cacheSet('c:' + key, v, ttlMs);
  return v;
}

/* ---- Al getoonde weetjes, zodat "Opnieuw" steeds iets nieuws laat zien ---- */

const SEEN_KEY = PREFIX + 'seen';
const SEEN_MAX = 3000;

function loadSeen() {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
  } catch {
    return [];
  }
}

const seen = new Set(loadSeen());

export function isSeen(key) {
  return seen.has(key);
}

export function markSeen(key) {
  seen.delete(key);
  seen.add(key);
  const arr = [...seen].slice(-SEEN_MAX);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(arr));
  } catch {
    /* negeren */
  }
}

export function unmarkSeen(keys) {
  keys.forEach((k) => seen.delete(k));
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    /* negeren */
  }
}
