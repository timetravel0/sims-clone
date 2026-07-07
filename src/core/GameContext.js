/**
 * GameContext — injectable singleton replacing all direct accesses to
 * `globalThis.window?._game` in AI/system modules.
 *
 * Benefits:
 *  - Testable in headless environments (call GameContext.set(mockGame))
 *  - No implicit coupling to DOM / global window
 *  - Single access point for game state across all AI logic
 *
 * Usage:
 *   // At game start (main.js or Game.js):
 *   import { GameContext } from './core/GameContext.js';
 *   GameContext.set(gameInstance);
 *
 *   // In AI modules:
 *   import { GameContext } from '../core/GameContext.js';
 *   const sims   = GameContext.get('sims')   ?? [];
 *   const clock  = GameContext.get('clock');
 *   const game   = GameContext.game;          // direct access to the full game
 */

let _game = null;

export const GameContext = {
  /** Register the game instance. Called once from main.js. */
  set(game) {
    _game = game;
  },

  /** Returns the full game instance. */
  get game() {
    return _game;
  },

  /**
   * Quick access to a top-level game property.
   * Returns undefined safely if the game is not yet initialised.
   * @param {string} key — e.g. 'sims', 'clock', 'socialDynamics', 'population'
   */
  get(key) {
    return _game?.[key];
  },

  /**
   * Returns the sim list, optionally excluding one ID.
   * @param {string|null} excludeId
   */
  sims(excludeId = null) {
    const all = _game?.sims ?? [];
    return excludeId ? all.filter(s => s.id !== excludeId) : all;
  },

  /** Returns a Sim by ID. */
  simById(id) {
    return (_game?.sims ?? []).find(s => s.id === id) ?? null;
  },

  /** Game hour (0–23). Default: 12 if clock is not yet available. */
  get hour() {
    return _game?.clock?.hour ?? 12;
  },

  /** Current game day. */
  get day() {
    return _game?.clock?.day ?? 0;
  },

  /** Returns the social dynamics system. */
  get socialDynamics() {
    return _game?.socialDynamics ?? null;
  },

  /** Returns the relationship graph. */
  get relationshipGraph() {
    return _game?.relationshipGraph ?? null;
  },

  /** Returns the population system. */
  get population() {
    return _game?.population ?? null;
  },

  /** Returns the global (cross-Sim) memory system. */
  get memorySystem() {
    return _game?.memorySystem ?? null;
  },

  /** True if the GameContext has been initialised. */
  get ready() {
    return _game !== null;
  },

  /** Reset (useful for tests). */
  reset() {
    _game = null;
  },
};
