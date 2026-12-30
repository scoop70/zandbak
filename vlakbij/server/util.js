// Kleine hulpklassen: cache, rate limiter en throttle (geen externe pakketten nodig).

export class TtlCache {
  constructor(maxEntries = 1000, ttlMs = 3600e3) {
    this.max = maxEntries;
    this.ttl = ttlMs;
    this.map = new Map();
  }
  get(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (Date.now() > e.exp) {
      this.map.delete(key);
      return undefined;
    }
    // LRU: opnieuw achteraan zetten
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
  }
  set(key, value) {
    this.map.delete(key);
    this.map.set(key, { value, exp: Date.now() + this.ttl });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
}

export class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.window = windowMs;
    this.hits = new Map();
  }
  allow(id) {
    const now = Date.now();
    const arr = (this.hits.get(id) || []).filter((t) => now - t < this.window);
    if (arr.length >= this.limit) {
      this.hits.set(id, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(id, arr);
    if (this.hits.size > 5000) this.hits.delete(this.hits.keys().next().value);
    return true;
  }
}

// Zorgt dat opeenvolgende aanroepen minstens `gapMs` uit elkaar liggen (Nominatim: max 1/s).
export class Throttle {
  constructor(gapMs) {
    this.gap = gapMs;
    this.next = 0;
  }
  async wait() {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}
