// State in memory is derived from the event table and from nothing else (I4).
// applyEvent is the only function that changes it; the server calls it for
// every event read at start and for every event it appends while running.
// Order 04-2 extends State and applyEvent; it keeps this shape.
import type { StoredEvent } from './store';

export interface State {
  epoch: number;
  events: number;
  restarts: number;
}

export function createState(): State {
  return { epoch: 1, events: 0, restarts: 0 };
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
    default:
      break;
  }
}
