// WebSocket-verbinding met automatische herverbinding en een React-hook voor de live toestand.
import { useEffect, useRef, useState } from 'react';
import type { AircraftFrame, CommandMessage, SatelliteFrame, ServerMessage, SkyFrame, SkylightConfig } from '../../../server/src/shared/types';

export interface LiveState {
  connected: boolean;
  config: SkylightConfig | null;
  aircraft: AircraftFrame | null;
  satellites: SatelliteFrame | null;
  sky: SkyFrame | null;
  version: string | null;
}

type Role = 'projector' | 'control' | 'status';

export class SkylightSocket {
  private ws: WebSocket | null = null;
  private retry = 0;
  private closed = false;
  state: LiveState = { connected: false, config: null, aircraft: null, satellites: null, sky: null, version: null };
  onChange: (s: LiveState) => void = () => {};
  onCommand: (c: CommandMessage) => void = () => {};

  constructor(private role: Role) {
    this.connect();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (!this.ws || this.ws.readyState > 1)) this.connect();
    });
  }

  private connect(): void {
    if (this.closed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ type: 'hello', role: this.role }));
      this.set({ connected: true });
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as ServerMessage;
      switch (msg.type) {
        case 'config': this.set({ config: msg.config }); break;
        case 'aircraft': this.set({ aircraft: msg }); break;
        case 'satellites': this.set({ satellites: msg }); break;
        case 'sky': this.set({ sky: msg }); break;
        case 'hello': this.set({ version: msg.version }); break;
        case 'command':
          if (msg.command === 'reload') location.reload();
          this.onCommand(msg);
          break;
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.set({ connected: false });
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => ws.close();
  }

  private set(p: Partial<LiveState>): void {
    this.state = { ...this.state, ...p };
    this.onChange(this.state);
  }

  command(command: CommandMessage['command'], value?: CommandMessage['value']): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'command', command, value }));
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }
}

/** React-hook: herrendert bij elke wijziging (gebruik niet voor de 60 fps-projector). */
export function useLive(role: Role): [LiveState, SkylightSocket | null] {
  const [state, setState] = useState<LiveState>({ connected: false, config: null, aircraft: null, satellites: null, sky: null, version: null });
  const ref = useRef<SkylightSocket | null>(null);
  useEffect(() => {
    const s = new SkylightSocket(role);
    s.onChange = setState;
    ref.current = s;
    return () => s.close();
  }, [role]);
  return [state, ref.current];
}

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({ error: res.statusText }))).error ?? res.statusText);
  return res.json() as Promise<T>;
}
