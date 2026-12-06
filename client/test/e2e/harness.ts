// Helper page of order 05-2: starts the game alone, on a fake simulation
// (client/test/fixtures/sim-port.ts). ?state=<FixtureState> shows a still
// picture of that state; without it the bare jumper runs with scripted gates.
// ?fps is read by the game itself.
import { configFor, shapeOf, SIM_VERSION } from '@hakaton/sim';
import { startGameWith, type GameSetup } from '../../src/game/game';
import { fixturePack, livePort, staticPort, type FixtureState } from '../fixtures/sim-port';

const STATES: readonly FixtureState[] = ['announce', 'row', 'hit', 'miss', 'air', 'airReady'];

const app = document.getElementById('app')!;
const wanted = new URLSearchParams(location.search).get('state');
const state = STATES.find((s) => s === wanted);
const port = state !== undefined ? staticPort(state) : livePort();

const setup: GameSetup = {
  round: { seed: 1830492211, simVersion: SIM_VERSION },
  shape: shapeOf(fixturePack),
  config: configFor(2),
  pack: fixturePack,
};

/** A finished run starts the next one, so the page can be played without a reload. */
function start(): void {
  let stop = (): void => {};
  stop = startGameWith(app, setup, (end) => {
    console.log(`run ended: ${end.end}, line ${end.result.height}, ${end.steps} steps, ${end.inputs.length} inputs`);
    window.setTimeout(() => {
      stop();
      start();
    }, 600);
  }, port);
}

start();
