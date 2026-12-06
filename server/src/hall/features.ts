// Which hall features this server version can carry end to end (task 06,
// plan decision 12). While one is not built, the settings the operator saves
// carry false for it, whatever the panel asked, and GET /api/op/state shows
// that real value. So no round is ever issued with bankRequired: true while
// POST /api/bank does not exist, and no run waits on a revive the server
// cannot finish.
//
// Both are on since task 05 was merged (2026-12-06, decision F): sim/ has
// CONTINUE, the game calls the hall layer through client/src/ui/hall-port.ts,
// and a revived run was replayed end to end with the server's own result.
// Set one back to false to keep that feature off whatever the panel asks.
export const REVIVE_READY = true;
export const BANK_READY = true;
