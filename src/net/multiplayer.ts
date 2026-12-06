import type {
  CoopSpellEvent,
  PublicRoomSummary,
  RoomState,
  SealId,
  SyncedBossState,
} from '../types/game';

export interface MultiplayerCallbacks {
  onStatus: (connected: boolean, clientId: string | null, error: string | null) => void;
  onRoomUpdate: (room: RoomState | null) => void;
  onBossSync: (bossState: SyncedBossState, hpScale: number) => void;
  onHostCommand: (cmd: {
    command: 'start' | 'next_stage' | 'set_stage' | 'boss_attack' | 'set_hp_scale';
    bossIndex?: number;
    hpScale?: number;
    damage?: number;
    intentName?: string;
    heavy?: boolean;
    style?: 'normal' | 'combo' | 'rain';
    quiet?: boolean;
    voice?: string;
    lockSeal?: SealId;
    lockSec?: number;
  }) => void;
  onCoopSpell: (ev: CoopSpellEvent) => void;
  onCoopSealBreak: (seal: SealId, fromName: string) => void;
}

/**
 * Dual-transport Multiplayer Client:
 * Tries native WebSocket (/ws) first, and automatically falls back to
 * HTTP Server-Sent Events (/api/stream) + POST (/api/msg) so Co-Op rooms
 * work reliably even behind strict HTTP proxies, iframes, or embedded webviews!
 */
export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private sse: EventSource | null = null;
  private transport: 'none' | 'ws' | 'sse' = 'none';
  private clientId: string | null = null;
  private callbacks: MultiplayerCallbacks;
  private connectingPromise: Promise<boolean> | null = null;
  /** 斷線重連：記住最後的房間與名字，連回來就自動歸隊 */
  private myName = '';
  private lastRoomCode: string | null = null;
  private reconnectTimer = 0;
  private reconnectAttempt = 0;
  private manualLeave = false;

  constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
  }

  private getWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  private handleIncoming(msg: Record<string, unknown>) {
    if (msg.type === 'welcome') {
      this.clientId = String(msg.clientId || '');
      this.callbacks.onStatus(true, this.clientId, null);
    } else if (msg.type === 'room_joined' || msg.type === 'room_update') {
      if (msg.clientId) this.clientId = String(msg.clientId);
      this.callbacks.onStatus(true, this.clientId, null);
      const room = (msg.room as RoomState) || null;
      if (room?.code) this.lastRoomCode = room.code;
      this.callbacks.onRoomUpdate(room);
    } else if (msg.type === 'room_left') {
      this.callbacks.onRoomUpdate(null);
    } else if (msg.type === 'boss_sync') {
      this.callbacks.onBossSync(msg.bossState as SyncedBossState, Number(msg.hpScale || 1));
    } else if (msg.type === 'host_command') {
      this.callbacks.onHostCommand({
        command: msg.command as 'start' | 'next_stage' | 'set_stage' | 'boss_attack' | 'set_hp_scale',
        bossIndex: typeof msg.bossIndex === 'number' ? msg.bossIndex : undefined,
        hpScale: typeof msg.hpScale === 'number' ? msg.hpScale : undefined,
        damage: typeof msg.damage === 'number' ? msg.damage : undefined,
        intentName: typeof msg.intentName === 'string' ? msg.intentName : undefined,
        heavy: Boolean(msg.heavy),
        style: msg.style === 'combo' || msg.style === 'rain' || msg.style === 'normal' ? msg.style : undefined,
        quiet: msg.quiet === true,
        voice: typeof msg.voice === 'string' ? msg.voice : undefined,
        lockSeal: ['fire', 'water', 'thunder', 'earth'].includes(String(msg.lockSeal)) ? (msg.lockSeal as SealId) : undefined,
        lockSec: typeof msg.lockSec === 'number' ? msg.lockSec : undefined,
      });
    } else if (msg.type === 'coop_spell') {
      this.callbacks.onCoopSpell(msg as unknown as CoopSpellEvent);
    } else if (msg.type === 'coop_seal_break') {
      this.callbacks.onCoopSealBreak(msg.seal as SealId, String(msg.fromName || '隊友'));
    } else if (msg.type === 'error') {
      this.callbacks.onStatus(true, this.clientId, String(msg.message || '連線錯誤'));
    }
  }

  private tryWebSocket(): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      try {
        const ws = new WebSocket(this.getWsUrl());
        const timer = window.setTimeout(() => {
          if (!settled) {
            try {
              ws.close();
            } catch {
              // ignore
            }
            done(false);
          }
        }, 1200);

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
            this.handleIncoming(msg);
            if (msg.type === 'welcome' && !settled) {
              clearTimeout(timer);
              this.ws = ws;
              this.transport = 'ws';
              done(true);
            }
          } catch {
            // ignore
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          done(false);
        };

        ws.onclose = () => {
          clearTimeout(timer);
          if (this.ws === ws) {
            this.ws = null;
            this.transport = 'none';
            this.callbacks.onStatus(false, null, null);
            this.callbacks.onRoomUpdate(null);
            this.scheduleReconnect();
          }
          done(false);
        };
      } catch {
        done(false);
      }
    });
  }

  private trySse(): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      if (typeof EventSource === 'undefined') {
        done(false);
        return;
      }

      try {
        const es = new EventSource('./api/stream');
        const timer = window.setTimeout(() => {
          if (!settled) {
            es.close();
            done(false);
          }
        }, 2500);

        es.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
            this.handleIncoming(msg);
            if (msg.type === 'welcome' && !settled) {
              clearTimeout(timer);
              this.sse = es;
              this.transport = 'sse';
              done(true);
            }
          } catch {
            // ignore
          }
        };

        es.onerror = () => {
          if (!settled) {
            clearTimeout(timer);
            es.close();
            done(false);
          }
        };
      } catch {
        done(false);
      }
    });
  }

  /** 斷線後自動重連（1s、2s、4s、8s…最多五次），連上就回到原本的房間 */
  private scheduleReconnect() {
    if (this.manualLeave || !this.lastRoomCode) return;
    if (this.reconnectTimer) return;
    if (this.reconnectAttempt >= 5) {
      this.callbacks.onStatus(false, null, '多人連線中斷，請重新整理頁面再試。');
      return;
    }
    const delay = Math.min(8000, 1000 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.callbacks.onStatus(false, null, '連線中斷，重新連線中……');
    this.reconnectTimer = window.setTimeout(async () => {
      this.reconnectTimer = 0;
      const ok = await this.ensureConnected();
      if (!ok) {
        this.scheduleReconnect();
        return;
      }
      this.reconnectAttempt = 0;
      if (this.lastRoomCode) {
        this.send({ type: 'join_room', code: this.lastRoomCode, name: this.myName || '隊友' });
      }
    }, delay);
  }

  async ensureConnected(): Promise<boolean> {
    if (this.transport === 'ws' && this.ws?.readyState === WebSocket.OPEN && this.clientId) return true;
    if (this.transport === 'sse' && this.sse?.readyState === EventSource.OPEN && this.clientId) return true;
    if (this.connectingPromise) return this.connectingPromise;

    this.connectingPromise = (async () => {
      const wsOk = await this.tryWebSocket();
      if (wsOk) return true;

      const sseOk = await this.trySse();
      if (sseOk) return true;

      this.callbacks.onStatus(
        false,
        null,
        '無法連線至多人房間伺服器（請確認以 npm start 啟動後端），單人模式可正常遊玩。'
      );
      return false;
    })().finally(() => {
      this.connectingPromise = null;
    });

    return this.connectingPromise;
  }

  private send(payload: Record<string, unknown>) {
    if (this.transport === 'ws' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return;
    }
    if (this.transport === 'sse' && this.clientId) {
      void fetch('./api/msg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: this.clientId, payload }),
      }).catch(() => {});
    }
  }

  async createRoom(name: string, bossIndex: number) {
    this.manualLeave = false;
    this.myName = name;
    const ok = await this.ensureConnected();
    if (!ok) return;
    this.send({ type: 'create_room', name, bossIndex });
  }

  async joinRoom(code: string, name: string) {
    this.manualLeave = false;
    this.myName = name;
    this.lastRoomCode = code.trim().toUpperCase();
    const ok = await this.ensureConnected();
    if (!ok) return;
    this.send({ type: 'join_room', code: this.lastRoomCode, name });
  }

  leaveRoom() {
    this.manualLeave = true;
    this.lastRoomCode = null;
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = 0;
    this.send({ type: 'leave_room' });
  }

  sendPlayerState(data: {
    hp: number;
    maxHp: number;
    shield: number;
    guarding: boolean;
    sealQueue: SealId[];
    activeSeal: SealId | null;
    totalDamage: number;
    avatar?: string;
    down?: boolean;
  }) {
    this.send({ type: 'player_state', ...data });
  }

  sendHostSync(bossState: SyncedBossState, hpScale: number) {
    this.send({
      type: 'host_sync',
      bossIndex: bossState.bossIndex,
      phase: bossState.phase,
      hpScale,
      bossState,
    });
  }

  sendHostCommand(payload: {
    command: 'start' | 'next_stage' | 'set_stage' | 'boss_attack' | 'set_hp_scale';
    bossIndex?: number;
    hpScale?: number;
    damage?: number;
    intentName?: string;
    heavy?: boolean;
    style?: 'normal' | 'combo' | 'rain';
    quiet?: boolean;
    voice?: string;
    lockSeal?: SealId;
    lockSec?: number;
  }) {
    this.send({ type: 'host_command', ...payload });
  }

  sendCoopSpell(payload: {
    spellName: string;
    element: SealId | 'arcane';
    color: string;
    damage: number;
    armorBreak: number;
    isCrit: boolean;
    isUltimate: boolean;
    voiceMult: number;
    healAll: number;
    shieldAll: number;
  }) {
    this.send({ type: 'coop_spell', ...payload });
  }

  sendCoopSealBreak(seal: SealId) {
    this.send({ type: 'coop_seal_break', seal });
  }

  async fetchOpenRooms(): Promise<PublicRoomSummary[]> {
    try {
      const res = await fetch('./api/rooms');
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.rooms) ? data.rooms : [];
    } catch {
      return [];
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
    this.transport = 'none';
  }
}
