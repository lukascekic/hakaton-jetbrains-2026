// Which hall features this server version can carry end to end (task 06,
// plan decision 12). While one is not built, the settings the operator saves
// carry false for it, whatever the panel asked, and GET /api/op/state shows
// that real value. So no round is ever issued with bankRequired: true while
// POST /api/bank does not exist, and no run waits on a revive the server
// cannot finish.
//
// Revive: the paths exist, but a revived run needs CONTINUE in sim/ (task 05)
// and the permit check in POST /api/run. Booth entry: POST /api/bank is not
// built yet. Flip each to true in the commit that makes it work.
export const REVIVE_READY = false;
export const BANK_READY = false;
