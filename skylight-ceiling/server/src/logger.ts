// Eenvoudige logger: console + bestand met rotatie op grootte + ringbuffer voor /status.
import fs from 'node:fs';
import path from 'node:path';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

class Logger {
  private level: Level = 'info';
  private file: string | null = null;
  private maxBytes = 5 * 1024 * 1024;
  private keep = 5;
  private stream: fs.WriteStream | null = null;
  private size = 0;
  private ring: string[] = [];

  configure(opts: { level: Level; file: string | null; maxSizeMB: number; keepFiles: number }): void {
    this.level = opts.level;
    this.maxBytes = Math.max(0.1, opts.maxSizeMB) * 1024 * 1024;
    this.keep = Math.max(1, opts.keepFiles);
    if (opts.file !== this.file) {
      this.stream?.end();
      this.stream = null;
      this.file = opts.file;
      if (this.file) {
        try {
          fs.mkdirSync(path.dirname(this.file), { recursive: true });
          this.size = fs.existsSync(this.file) ? fs.statSync(this.file).size : 0;
          this.stream = fs.createWriteStream(this.file, { flags: 'a' });
          this.stream.on('error', (e) => {
            console.error(`[logger] kan niet schrijven naar ${this.file}: ${e.message}`);
            this.stream = null;
          });
        } catch (e) {
          console.error(`[logger] logbestand niet beschikbaar: ${(e as Error).message}`);
        }
      }
    }
  }

  recent(n = 200): string[] {
    return this.ring.slice(-n);
  }

  private rotate(): void {
    if (!this.file || !this.stream) return;
    this.stream.end();
    try {
      for (let i = this.keep - 1; i >= 1; i--) {
        const from = `${this.file}.${i}`;
        if (fs.existsSync(from)) fs.renameSync(from, `${this.file}.${i + 1}`);
      }
      fs.renameSync(this.file, `${this.file}.1`);
      const tooOld = `${this.file}.${this.keep + 1}`;
      if (fs.existsSync(tooOld)) fs.unlinkSync(tooOld);
    } catch (e) {
      console.error(`[logger] rotatie mislukt: ${(e as Error).message}`);
    }
    this.size = 0;
    this.stream = fs.createWriteStream(this.file, { flags: 'a' });
  }

  private write(level: Level, scope: string, msg: string, err?: unknown): void {
    if (ORDER[level] < ORDER[this.level]) return;
    const errText = err instanceof Error ? ` – ${err.message}` : err !== undefined ? ` – ${String(err)}` : '';
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}${errText}`;
    (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
    this.ring.push(line);
    if (this.ring.length > 500) this.ring.splice(0, this.ring.length - 500);
    if (this.stream) {
      const buf = line + '\n';
      this.stream.write(buf);
      this.size += Buffer.byteLength(buf);
      if (this.size > this.maxBytes) this.rotate();
    }
    if (level === 'debug' && err instanceof Error && err.stack) console.log(err.stack);
  }

  scope(name: string) {
    return {
      debug: (m: string, e?: unknown) => this.write('debug', name, m, e),
      info: (m: string, e?: unknown) => this.write('info', name, m, e),
      warn: (m: string, e?: unknown) => this.write('warn', name, m, e),
      error: (m: string, e?: unknown) => this.write('error', name, m, e),
    };
  }
}

export const logger = new Logger();
export type ScopedLogger = ReturnType<Logger['scope']>;
