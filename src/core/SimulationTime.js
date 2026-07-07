export function simulationNow(game) {
  const value = game?.simulationTimeSeconds;
  if (Number.isFinite(value)) return value;
  return Number(game?.tick ?? 0);
}

export function advanceSimulationTime(game, deltaSeconds) {
  const delta = Number(deltaSeconds);
  if (!game || !Number.isFinite(delta) || delta <= 0) return simulationNow(game);
  game.simulationTimeSeconds = simulationNow(game) + delta;
  return game.simulationTimeSeconds;
}

export function deadlineAfter(game, durationSeconds) {
  return simulationNow(game) + Math.max(0, Number(durationSeconds) || 0);
}
