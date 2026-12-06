// Consistency check for design/tuning.json. Not game code.
// Run: node design/check-tuning.mjs
// Part 1 fails the process when a rule is broken. Part 2 prints a model of round length:
// a model with assumed player profiles, not a measurement.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const t = JSON.parse(readFileSync(join(here, "tuning.json"), "utf8"));

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
};

// ---------- Part 1: rules ----------

// 1. Every value converts to simulation units without a remainder.
const walk = (node, path, visit) => {
  for (const [key, value] of Object.entries(node)) {
    const p = path ? `${path}.${key}` : key;
    if (value && typeof value === "object") walk(value, p, visit);
    else visit(p, key, value);
  }
};
let unitProblems = 0;
walk(t, "", (path, key, value) => {
  if (typeof value !== "number") return;
  if (!Number.isInteger(value)) { unitProblems++; console.log(`     not an integer: ${path}`); return; }
  const isTime = /Ms$/.test(key) || key === "ms";
  const isAccel = key === "gravity";
  const isSpeed = /Speed$/.test(key) || key === "speedStepUp" || key === "speedMax";
  if (isTime && value % 50 !== 0) { unitProblems++; console.log(`     time not a multiple of 50 ms: ${path}`); }
  if (isAccel && value % 225 !== 0) { unitProblems++; console.log(`     accel not a multiple of 225: ${path}`); }
  if (isSpeed && value % 15 !== 0) { unitProblems++; console.log(`     speed not a multiple of 15: ${path}`); }
});
check(unitProblems === 0, "all values are integers and convert to steps and subpixels exactly");

// 2. Jump reaches the largest platform gap with room to spare.
const jumpHeight = (t.kodee.jumpSpeed ** 2) / (2 * t.kodee.gravity);
const airTime = (2 * t.kodee.jumpSpeed) / t.kodee.gravity;
check(t.platforms.gapEndPx <= 0.8 * jumpHeight,
  `largest platform gap ${t.platforms.gapEndPx} px <= 80% of jump height ${jumpHeight} px`);

// 3. Sideways reach: the next guaranteed platform is reachable during one jump.
const timeToLand = (gap) => t.kodee.jumpSpeed / t.kodee.gravity + Math.sqrt((2 * (jumpHeight - gap)) / t.kodee.gravity);
const reachAtMaxGap = t.kodee.steerSpeed * timeToLand(t.platforms.gapEndPx);
check(t.platforms.maxSidewaysPx <= 0.6 * reachAtMaxGap,
  `sideways offset ${t.platforms.maxSidewaysPx} px <= 60% of reach ${Math.round(reachAtMaxGap)} px at the largest gap`);

// 4. Gate rows span the whole width, so a row cannot be skipped.
const g = t.gates;
check(2 * g.marginPx + 2 * g.twoWidthPx + g.twoGapPx === t.world.widthPx, "two gates plus margins fill the world width");
check(2 * g.marginPx + 3 * g.threeWidthPx + 2 * g.threeGapPx === t.world.widthPx, "three gates plus margins fill the world width");

// 5. Chip text fits the narrowest gate. JetBrains Mono advance is 0.6 em.
const chipWidth = t.display.chipMaxChars * t.display.chipFontPx * 0.6;
check(chipWidth <= g.threeWidthPx - 12,
  `${t.display.chipMaxChars} characters at ${t.display.chipFontPx} px = ${chipWidth.toFixed(1)} px <= gate ${g.threeWidthPx} px minus 12 px padding`);
const labelWidth = t.display.enemyLabelMaxChars * t.display.enemyLabelFontPx * 0.6;
check(labelWidth <= 200, `enemy label of ${t.display.enemyLabelMaxChars} characters = ${labelWidth.toFixed(1)} px <= 200 px`);

// 6. Reading time. A gate row must be visible at least 1 s before Kodee reaches it,
//    on the smallest supported view, at the fastest pace normal jumps allow.
const climbRate = (gap) => gap / timeToLand(gap);
const fastestClimb = climbRate(t.platforms.gapEndPx);
const lookAhead = (viewHeight) => viewHeight - t.world.anchorBelowPx - t.display.hudHeightPx;
const readSmall = lookAhead(t.display.minViewHeightPx) / fastestClimb;
const readNominal = lookAhead(640) / fastestClimb;
check(readSmall >= 1.0,
  `reading time on a ${t.display.minViewHeightPx} px view at ${Math.round(fastestClimb)} px/s = ${readSmall.toFixed(2)} s >= 1 s (640 px view: ${readNominal.toFixed(2)} s)`);

// 7. The swarm must end every round, also for a player who never picks a wrong gate.
//    A right gate resets the swarm to the leash, so at top speed the swarm has to close
//    the whole leash between two gate rows.
const rowInterval = g.everyPx / fastestClimb;
const speedThatAlwaysWins = fastestClimb + t.swarm.leashPx / rowInterval;
check(t.swarm.speedMax > speedThatAlwaysWins,
  `swarm top speed ${t.swarm.speedMax} px/s > ${Math.round(speedThatAlwaysWins)} px/s, the speed that catches a perfect player between two gate rows`);
for (const [level, d] of Object.entries(t.difficulty)) {
  const stepsNeeded = Math.ceil((speedThatAlwaysWins - d.swarmStartSpeed) / t.swarm.speedStepUp);
  const longest = (d.swarmStartMs + stepsNeeded * d.swarmStepEveryMs) / 1000 + rowInterval;
  check(longest <= 300, `difficulty ${level}: a perfect player is caught by about ${Math.round(longest)} s (limit 300 s; the contract allows 600 s)`);
}

// 8. Launch from a right gate does not run into the next gate row.
const launchHeight = (g.launchSpeed ** 2) / (2 * t.kodee.gravity);
check(launchHeight + 240 <= g.everyPx, `launch height ${launchHeight} px + 240 px < gate spacing ${g.everyPx} px`);
check(launchHeight >= g.bandHeightPx - g.triggerAtPx + g.enemyAbovePx + 100,
  `launch height ${launchHeight} px carries Kodee through the enemy, ${g.enemyAbovePx} px above the band`);

// 9. Air stairs are reachable with the stair jump, a row of stairs fills the width,
//    and a stair that collapses drops Kodee onto the row below, not out of the round.
const stairJump = (t.air.stairJumpSpeed ** 2) / (2 * t.kodee.gravity);
check(t.air.stairEveryPx <= 0.8 * stairJump, `Air stair spacing ${t.air.stairEveryPx} px <= 80% of stair jump ${stairJump} px`);
check(2 * t.air.marginPx + t.air.stairsPerRow * t.air.stairWidthPx + (t.air.stairsPerRow - 1) * t.air.columnGapPx === t.world.widthPx,
  `${t.air.stairsPerRow} Air stairs plus gaps and margins fill the world width`);
check(t.air.stairEveryPx < t.world.anchorBelowPx,
  `a collapsed Air stair drops ${t.air.stairEveryPx} px to the row below, less than the fall limit of ${t.world.anchorBelowPx} px`);
check(t.air.fakeEveryRows >= 2, "an invented stair never comes in two rows in a row, so the stair under it is real");

// 9a. Gates are panes Kodee flies through. A row is a band; the pane is decided where Kodee's
//     center crosses the trigger line on the way up. Below the band stands one approach
//     platform in the middle; above each pane stands an exit platform.
const riseTime = (height) => (t.kodee.jumpSpeed - Math.sqrt(t.kodee.jumpSpeed ** 2 - 2 * t.kodee.gravity * height)) / t.kodee.gravity;
const toTrigger = g.approachPx + g.triggerAtPx;
check(toTrigger <= 0.8 * jumpHeight,
  `the trigger line is ${toTrigger} px above the approach platform, within 80% of the jump height ${jumpHeight} px`);
const farthestPane = t.world.widthPx / 2 - (g.marginPx + g.threeWidthPx / 2);
const sideReach = t.kodee.steerSpeed * riseTime(toTrigger);
check(sideReach >= farthestPane,
  `from the approach platform Kodee can steer ${Math.round(sideReach)} px before the trigger; the farthest pane center is ${farthestPane} px away`);
check(g.bandHeightPx - g.triggerAtPx + g.exitAbovePx <= 0.8 * jumpHeight,
  `after a wrong pane the bounce at the trigger reaches the exit platform, ${g.bandHeightPx - g.triggerAtPx + g.exitAbovePx} px higher`);
check(g.approachWidthPx >= t.platforms.widthStartPx, "the approach platform is at least as wide as the widest ordinary platform");

// 9b. At the wall Kodee's center is still inside the outer pane, and the picture stays on the screen.
check(t.kodee.minCenterPx >= g.marginPx && t.kodee.minCenterPx < g.marginPx + g.threeWidthPx,
  `at the wall (center ${t.kodee.minCenterPx} px) Kodee is inside the outer pane`);
check(t.kodee.minCenterPx >= t.kodee.widthPx / 2 && t.kodee.maxCenterPx === t.world.widthPx - t.kodee.minCenterPx,
  "the wall limits keep the whole picture of Kodee on the screen, and are symmetric");

// 10. A recruit must survive 900 steps (contract, revive). Grace covers them.
check(t.grace.ms * 3 / 50 >= 900, `grace of ${t.grace.ms} ms covers the 900 steps a recruit must survive`);

// 11. The flat config that sim/ configFor(difficulty) returns: no key twice, integers only.
const SIM_BLOCKS = ["world", "kodee", "platforms", "gates", "swarm", "ide", "air", "grace", "continue"];
const flatten = (level) => {
  const config = {};
  const put = (key, value) => {
    if (typeof value !== "number") return;
    if (key in config) throw new Error(`key twice in the flat config: ${key}`);
    config[key] = value;
  };
  for (const block of SIM_BLOCKS) {
    for (const [key, value] of Object.entries(t[block])) put(block + key[0].toUpperCase() + key.slice(1), value);
  }
  for (const [key, value] of Object.entries(t.difficulty[level])) put(key, value);
  return config;
};
let flatOk = true;
for (const level of Object.keys(t.difficulty)) {
  try {
    if (!Object.values(flatten(level)).every(Number.isInteger)) flatOk = false;
  } catch (error) {
    flatOk = false;
    console.log(`     ${error.message}`);
  }
}
check(flatOk, `the flat config has ${Object.keys(flatten("2")).length} keys per difficulty, none twice, integers only`);

// node design/check-tuning.mjs --config 2   prints the flat config and stops.
const configArg = process.argv.indexOf("--config");
if (configArg > 0) {
  console.log(JSON.stringify(flatten(process.argv[configArg + 1] || "2"), null, 2));
  process.exit(failures.length > 0 ? 1 : 0);
}

// Which gate Kodee lands on is decided by the center of Kodee: these are the borders.
const borders = (count, width, gap) => Array.from({ length: count - 1 }, (_, i) => g.marginPx + (i + 1) * width + i * gap + gap / 2);
console.log(`\ngate borders by Kodee's center: two gates ${borders(2, g.twoWidthPx, g.twoGapPx)} px · three gates ${borders(3, g.threeWidthPx, g.threeGapPx).join(" and ")} px`);
console.log(`jump height ${jumpHeight} px · air time ${(airTime * 1000).toFixed(0)} ms · launch ${launchHeight} px · Air stair jump ${stairJump} px`);
console.log(`climb rate with normal jumps: ${Math.round(climbRate(t.platforms.gapStartPx))} px/s at the first gap, ${Math.round(fastestClimb)} px/s at the largest`);

// ---------- Part 2: round-length model ----------
// Assumptions, to be replaced by measurements from the first playable build:
// climb = sustained climb rate in px/s; knows = chance to pick the right gate without a hint;
// fall = chance per second of a fatal fall after the grace period.
const profiles = [
  { name: "beginner", climb: 55, knows: 0.5, fall: 0.02 },
  { name: "casual", climb: 95, knows: 0.65, fall: 0.01 },
  { name: "good", climb: 130, knows: 0.85, fall: 0.004 },
  { name: "expert", climb: 160, knows: 0.95, fall: 0.0015 },
];

// Small seeded generator, so the table is the same on every run.
const makeRandom = (seed) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

const playRound = (profile, d, random) => {
  const dt = 0.05;
  let time = 0, height = 0, gap = t.swarm.leashPx;
  let nextGate = g.firstAtPx, row = 0, correct = 0, hintRows = 1, ideOn = false;
  let airAt = d.airAtCorrect, airUntil = -1;
  for (;;) {
    time += dt;
    const inAir = time < airUntil;
    const airRate = t.air.stairEveryPx / 0.75;
    const climb = inAir ? Math.max(profile.climb, airRate) : profile.climb;
    height += climb * dt;
    if (time * 1000 >= d.swarmStartMs) {
      const steps = Math.floor((time * 1000 - d.swarmStartMs) / d.swarmStepEveryMs);
      const swarm = Math.min(t.swarm.speedMax, d.swarmStartSpeed + steps * t.swarm.speedStepUp);
      gap = Math.min(t.swarm.leashPx, gap - (swarm - climb) * dt);
    }
    if (!inAir && height >= nextGate) {
      row++;
      const hinted = hintRows > 0;
      if (hinted) hintRows--;
      const right = hinted || random() < profile.knows;
      if (right) {
        correct++;
        height += launchHeight;
        gap = t.swarm.leashPx;
        if (!ideOn && correct >= d.ideAtCorrect) { ideOn = true; hintRows = t.ide.hintRowsOnUnlock; }
        if (correct >= airAt) { airAt = correct + d.airEveryCorrect; airUntil = time + t.air.durationMs / 1000; }
      } else {
        gap -= t.swarm.wrongGateJumpPx;
        if (ideOn) hintRows = t.ide.hintRowsAfterWrong;
      }
      nextGate = height + g.everyPx + (time < airUntil ? t.air.noGateAfterPx : 0);
    }
    const afterGrace = time * 1000 > t.grace.ms;
    if (gap <= 0 || (afterGrace && random() < profile.fall * dt) || time > 600) {
      return { time, lines: Math.floor(height / t.world.linePx), rows: row, correct };
    }
  }
};

const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];

console.log("\nRound-length model (assumed profiles, 2000 rounds each). Target: median 40 to 90 s on Normal.");
console.log("difficulty  profile    median s   p10 s   p90 s   median line   gate rows");
for (const [level, d] of Object.entries(t.difficulty)) {
  for (const profile of profiles) {
    const random = makeRandom(1000 + Number(level) * 17 + profile.climb);
    const rounds = Array.from({ length: 2000 }, () => playRound(profile, d, random));
    const times = rounds.map((r) => r.time).sort((a, b) => a - b);
    const line = [
      d.label.padEnd(11), profile.name.padEnd(10),
      median(times).toFixed(0).padStart(8), times[200].toFixed(0).padStart(7), times[1800].toFixed(0).padStart(7),
      String(median(rounds.map((r) => r.lines))).padStart(13), String(median(rounds.map((r) => r.rows))).padStart(11),
    ].join(" ");
    console.log(line);
  }
}

// Advantage of knowing over guessing, at equal skill (casual climb, Normal).
const advantage = (knows) => {
  const random = makeRandom(4242);
  const profile = { name: "x", climb: 95, knows, fall: 0.01 };
  return median(Array.from({ length: 4000 }, () => playRound(profile, t.difficulty["2"], random).lines));
};
const guess2 = advantage(0.5), knowsAll = advantage(1.0);
console.log(`\nKnowledge at equal skill (casual, Normal): guessing ${guess2} lines, knowing every pair ${knowsAll} lines, ratio ${(knowsAll / guess2).toFixed(2)}`);

if (failures.length > 0) {
  console.error(`\n${failures.length} rule(s) failed`);
  process.exit(1);
}
console.log("\nall rules hold");
