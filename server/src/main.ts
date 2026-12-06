// Process entry: settings, event table, one server_started event, listen.
//   node server/dist/main.mjs                 run the server
//   node server/dist/main.mjs --bench-replay  time the longest allowed replay, then exit
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_INPUTS, MAX_STEPS, MOVE_EVERY_STEPS } from '@hakaton/contract';
import { configFor, replay, shapeOf, SIM_VERSION, type Input } from '@hakaton/sim';
import { buildApp } from './app';
import { readEnv, startupLines } from './env';
import { linkUrl } from './routes/auth';
import { EventStore } from './store';

function benchReplay(): void {
  const inputs: Input[] = [];
  for (let k = 0; k < MAX_STEPS && inputs.length < MAX_INPUTS; k += MOVE_EVERY_STEPS) inputs.push([k, 1, (k * 37) % 1024]);
  const round = { seed: 1830492211, simVersion: SIM_VERSION };
  const shape = shapeOf({ pairs: [{ traps: [{}] }] });
  const times: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const t = process.hrtime.bigint();
    replay(round, shape, configFor(2), inputs, MAX_STEPS, false);
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ bench: 'replay', steps: MAX_STEPS, inputs: inputs.length, medianMs: times[3]!.toFixed(1), maxMs: times[6]!.toFixed(1) }));
}

async function main(): Promise<void> {
  if (process.argv.includes('--bench-replay')) {
    benchReplay();
    return;
  }
  const env = readEnv();
  mkdirSync(env.dataDir, { recursive: true });
  const store = new EventStore(join(env.dataDir, 'events.sqlite'), () => {
    // Check P3: write the next command's event, then die before memory changes.
    if (env.faultExitAfterCommit) process.kill(process.pid, 'SIGKILL');
  });
  const app = buildApp({ env, store, now: () => Date.now() });
  app.record({
    ts: Date.now(), type: 'server_started', key: null, epoch: app.state.epoch,
    body: { simVersion: SIM_VERSION, verifyMode: 'replay' }, outcome: null,
  });
  await app.fastify.listen({ port: env.port, host: '0.0.0.0' });
  console.log(`hakaton ${env.appVersion} on port ${env.port}, data in ${env.dataDir}, ${app.state.events} events`);
  if (!env.production) {
    const booth = app.access.links()[0];
    const ctxLike = { env, access: app.access } as Parameters<typeof linkUrl>[0];
    for (const line of startupLines(env, booth ? linkUrl(ctxLike, booth.id) : null)) console.log(line);
  }
  const stop = () => {
    app.fastify.close().finally(() => {
      store.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
