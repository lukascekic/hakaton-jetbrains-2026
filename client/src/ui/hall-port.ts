// The hall layer as the phone screens see it: revive after a fall, the frozen
// run after a refresh, the recruit's mission, the booth code. The rest of
// client/src/ui and main.ts import the hall only from here.
//
// Task 06 is merged into this build, so the stand-in that lived here is
// replaced by the hall layer itself, as this file said it would be.
export * from '../hall';
