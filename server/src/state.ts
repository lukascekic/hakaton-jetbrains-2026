// State in memory is derived from the event table and from nothing else (I4).
// applyEvent is the only function that changes it; the server calls it for
// every event read at start and for every event it appends while running.
import type { RoundConfig, RunRequest, RunResponse } from '@hakaton/contract';
import type { PackShape } from '@hakaton/sim';
import type { StoredEvent } from './store';

export interface Settings {
  eventName: string;
  prizes: string;
  difficulty: 1 | 2 | 3;
  packId: string;
  reviveEnabled: boolean;
  bankRequired: boolean;
}

/** One accepted run, as the table and the statistics need it. */
export interface RunRecord {
  /** Event id: "earlier" on the table means a smaller id (ugovor, section 4, rule 3). */
  id: number;
  ts: number;
  runId: string;
  playerId: string;
  epoch: number;
  hour: number;
  height: number;
  verify: RunResponse['verify'];
  mismatch: boolean;
  /** The run arrived at the hour boundary or after it, whatever `why` shows first. */
  late: boolean;
  why: RunResponse['why'];
}

export interface Winner { playerId: string; nick: string; height: number; runId: string }

export interface State {
  epoch: number;
  events: number;
  restarts: number;
  settings: Settings;
  /** configHash -> config, from config_issued. */
  configs: Map<string, RoundConfig>;
  /** packHash -> pack shape, from pack_seen. */
  packShapes: Map<string, { packId: string; shape: PackShape }>;
  /** playerId -> nick. The first run names the player; later runs do not change it. */
  nicks: Map<string, string>;
  hidden: Set<string>;
  /** "epoch:hour" -> accepted runs of that hour, in event order. */
  runsByHour: Map<string, RunRecord[]>;
  /** playerId -> ts of the last accepted run, for the rate limit. */
  lastRunTs: Map<string, number>;
  /** "epoch:hour" -> winner from hour_final (null: no winner). */
  finals: Map<string, Winner | null>;
  /** runIds entered at the booth (task 06); the first entry of a run stands. */
  banked: Set<string>;
}

export const DEFAULT_SETTINGS: Settings = {
  eventName: 'Hakaton 2026',
  prizes: 'Kodee for the record of the hour',
  difficulty: 2,
  packId: 'kotlin',
  reviveEnabled: false,
  bankRequired: false,
};

export const HOUR_MS = 3_600_000;
/** The end of the hour plus 120 s (ugovor, section 4, "Granica sata"). */
export const hourBoundary = (hour: number): number => (hour + 1) * HOUR_MS + 120_000;
export const hourOf = (ts: number): number => Math.floor(ts / HOUR_MS);
export const hourKey = (epoch: number, hour: number): string => `${epoch}:${hour}`;

export function createState(): State {
  return {
    epoch: 1,
    events: 0,
    restarts: 0,
    settings: { ...DEFAULT_SETTINGS },
    configs: new Map(),
    packShapes: new Map(),
    nicks: new Map(),
    hidden: new Set(),
    runsByHour: new Map(),
    lastRunTs: new Map(),
    finals: new Map(),
    banked: new Set(),
  };
}

export function applyEvent(state: State, e: StoredEvent): void {
  state.events += 1;
  switch (e.type) {
    case 'server_started':
      state.restarts += 1;
      break;
    case 'event_reset':
      state.epoch += 1;
      break;
    case 'settings_changed': {
      // The outcome carries the settings as accepted (task 06: features not built stay off); the body as sent.
      const accepted = (e.outcome?.body as { settings?: Settings } | undefined)?.settings;
      state.settings = { ...(accepted ?? (e.body as { settings: Settings }).settings) };
      break;
    }
    case 'config_issued': {
      const b = e.body as { configHash: string; config: RoundConfig };
      state.configs.set(b.configHash, b.config);
      break;
    }
    case 'pack_seen': {
      const b = e.body as { packId: string; packHash: string; shape: PackShape };
      state.packShapes.set(b.packHash, { packId: b.packId, shape: b.shape });
      break;
    }
    case 'player_named': {
      const b = e.body as { playerId: string; nick: string };
      state.nicks.set(b.playerId, b.nick);
      break;
    }
    case 'player_hidden': {
      const b = e.body as { playerId: string; hidden: boolean };
      if (b.hidden) state.hidden.add(b.playerId);
      else state.hidden.delete(b.playerId);
      break;
    }
    case 'run_accepted': {
      const req = e.body as RunRequest;
      const out = (e.outcome as { body: RunResponse }).body;
      if (!state.nicks.has(req.playerId)) state.nicks.set(req.playerId, req.nick);
      state.lastRunTs.set(req.playerId, e.ts);
      const k = hourKey(out.epoch, out.hour);
      let list = state.runsByHour.get(k);
      if (!list) state.runsByHour.set(k, (list = []));
      list.push({
        id: e.id, ts: e.ts, runId: req.runId, playerId: req.playerId, epoch: out.epoch, hour: out.hour,
        height: out.height, verify: out.verify, mismatch: out.mismatch, why: out.why,
        late: e.ts >= hourBoundary(out.hour),
      });
      break;
    }
    case 'banked': {
      const out = (e.outcome as { body: { runId: string } }).body;
      state.banked.add(out.runId);
      break;
    }
    case 'hour_final': {
      const b = e.body as { hour: number; winner: Winner | null };
      state.finals.set(hourKey(e.epoch, b.hour), b.winner);
      break;
    }
    default:
      break;
  }
}
