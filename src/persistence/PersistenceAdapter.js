/**
 * PersistenceAdapter — storage abstraction for SaveLoad and the experiment log.
 *
 * SaveLoad no longer talks to localStorage directly; it goes through an adapter.
 * This makes it possible to swap storage backends (SqlJsAdapter — SQLite WASM on
 * OPFS — or LocalStorageAdapter) without touching the simulation or SaveLoad
 * logic. See docs/TECHNICAL.md.
 *
 * Contract (all methods are async / await-compatible):
 *   saveSlot(slot, data)          → store a full save blob for a slot
 *   readSlot(slot)                → the stored blob, or null
 *   hasSlot(slot)                 → boolean
 *   deleteSlot(slot)              → void
 *   listSlots()                   → [{ slot, data|null }]
 *   appendEvent(runId, event)     → append one event to a run's event log
 *   queryEvents(runId, filters)   → query normalized event rows
 *   listRunIds()                  → known experiment run ids
 *   compareRuns(runIds)           → aggregate run comparison
 *   saveRelationshipSnapshot(...) → store directional relationship snapshot rows
 *   queryRelationshipSnapshots(...) → query relationship snapshots
 *   saveSnapshot(runId, state)    → store a state snapshot, returns snapshotId
 *   loadSnapshot(runId, id)       → the snapshot, or null
 *
 * The LocalStorageAdapter implements these synchronously. Direct values are
 * still `await`-compatible, while SaveLoad also supports asynchronous adapters
 * such as the SQL.js backend through the same contract.
 */
export class PersistenceAdapter {
  /** @returns {any} */
  saveSlot(_slot, _data)        { throw new Error('PersistenceAdapter.saveSlot not implemented'); }
  /** @returns {any} */
  readSlot(_slot)               { throw new Error('PersistenceAdapter.readSlot not implemented'); }
  /** @returns {any} */
  hasSlot(_slot)                { throw new Error('PersistenceAdapter.hasSlot not implemented'); }
  /** @returns {any} */
  deleteSlot(_slot)             { throw new Error('PersistenceAdapter.deleteSlot not implemented'); }
  /** @returns {any} */
  listSlots()                   { throw new Error('PersistenceAdapter.listSlots not implemented'); }
  /** @returns {any} */
  appendEvent(_runId, _event)   { throw new Error('PersistenceAdapter.appendEvent not implemented'); }
  /** @returns {any} */
  queryEvents(_runId, _filters = {}) { throw new Error('PersistenceAdapter.queryEvents not implemented'); }
  /** @returns {any} */
  listRunIds()                   { throw new Error('PersistenceAdapter.listRunIds not implemented'); }
  /** @returns {any} */
  compareRuns(_runIds = [])      { throw new Error('PersistenceAdapter.compareRuns not implemented'); }
  /** @returns {any} */
  saveRelationshipSnapshot(_runId, _tick, _rows = []) { throw new Error('PersistenceAdapter.saveRelationshipSnapshot not implemented'); }
  /** @returns {any} */
  queryRelationshipSnapshots(_runId, _filters = {}) { throw new Error('PersistenceAdapter.queryRelationshipSnapshots not implemented'); }
  /** @returns {any} */
  saveSnapshot(_runId, _state)  { throw new Error('PersistenceAdapter.saveSnapshot not implemented'); }
  /** @returns {any} */
  loadSnapshot(_runId, _id)     { throw new Error('PersistenceAdapter.loadSnapshot not implemented'); }
}
