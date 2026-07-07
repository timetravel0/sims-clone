import { bus } from '../core/EventBus.js';
import { TREATMENTS, TREATMENT_BY_ID, pickTreatment } from '../config/treatments.js';
import { deadlineAfter, simulationNow } from '../core/SimulationTime.js';

export { TREATMENTS };

/**
 * DoctorService — paid medical treatment (WP7 / Milestone 11).
 *
 * Illness becomes actionable: a doctor resolves health problems for a fee.
 *  - Manual (player): `book(personId, treatmentId)` from the UI.
 *  - Autonomous: when a household Sim falls ill above a severity threshold and
 *    can afford care, they book it themselves.
 *
 * A booking models a home doctor visit / clinic trip as a short delay; on
 * arrival the fee is debited and the illness is treated. Budget is always
 * checked, and every booking/treatment is logged (story + events) so headless
 * can report medical activity.
 */
const AUTO_SEVERITY  = 0.45;  // autonomous care kicks in at/above this severity
const ARRIVAL_TICKS  = 30;    // delay between booking and the doctor arriving
// Survival reserve: autonomous care must never spend the household into starvation
// (the §18.9k medical drain that killed Chiara/Daniele in the 2026-06-24 log).
const MEAL_COST              = 15; // ponytail: § per meal — parity with CookMealAction's const
const RESERVE_MEALS_PER_MEMBER = 6; // ~3 meals/day × 2 days kept clear of auto-medical spend

export class DoctorService {
  constructor(game) {
    this._game = game;
    this._pending = new Map(); // personId → { treatmentId, dueTime, auto }
    this._off = bus.on('health:stateChanged', e => this._onState(e));
  }

  _onState({ personId, state, severity, illness }) {
    if (state !== 'ill') return;
    if (!this._game.population?.isHouseholdMember?.(personId)) return;
    if ((severity ?? 0) < AUTO_SEVERITY) return;
    this.book(personId, null, { auto: true, illness, severity });
  }

  /**
   * Book a treatment. `treatmentId` null = auto-pick by illness/severity/funds.
   * Returns the chosen treatment id, or null if none could be booked.
   */
  book(personId, treatmentId = null, { auto = false, illness, severity } = {}) {
    const person = this._game.population?.getPerson?.(personId);
    if (!person || person.dead) return null;
    if ((person.health?.state ?? 'healthy') === 'healthy') return null;
    if (this._pending.has(personId)) return null;

    const funds = this._game.budgetSystem?.funds ?? 0;
    const ill = illness ?? person.health?.illness ?? '';
    const sev = severity ?? person.health?.severity ?? 0;
    // Autonomous care may only spend funds above the household's food reserve;
    // the player booking manually can still spend down to zero.
    const reserve = auto ? this._foodReserve() : 0;
    const treatment = treatmentId
      ? TREATMENT_BY_ID.get(treatmentId)
      : pickTreatment(ill, sev, Math.max(0, funds - reserve));
    if (!treatment) return null;                 // nothing affordable/appropriate
    if (funds < treatment.cost) return null;
    if (auto && funds - treatment.cost < reserve) return null; // would breach food reserve

    const dueTime = deadlineAfter(this._game, ARRIVAL_TICKS);
    this._pending.set(personId, { treatmentId: treatment.id, dueTime, dueTick: dueTime, auto });
    bus.emit('health:treatmentBooked', { personId, personName: person.name, treatmentId: treatment.id, cost: treatment.cost, auto });
    bus.emit('story:entry', {
      simId: personId,
      text: `${person.name} ha prenotato una visita medica (${treatment.label}).`,
      cat: 'family', category: 'family',
    });
    return treatment.id;
  }

  /** § kept clear of autonomous medical spend so the household can always eat. */
  _foodReserve() {
    const members = (this._game.population?.householdMembers?.() ?? []).length;
    return MEAL_COST * Math.max(1, members) * RESERVE_MEALS_PER_MEMBER;
  }

  /** Immediate treatment (no delay) — used by tests/console. */
  treatNow(personId, treatmentId = null) {
    const ok = this.book(personId, treatmentId);
    if (ok) this._resolve(personId);
    return ok;
  }

  update() {
    const now = simulationNow(this._game);
    for (const [personId, p] of [...this._pending]) {
      if (now >= (p.dueTime ?? p.dueTick ?? 0)) this._resolve(personId);
    }
  }

  serialise() {
    return { pending: Object.fromEntries(this._pending) };
  }

  restore(data = {}) {
    this._pending.clear();
    for (const [personId, pending] of Object.entries(data.pending ?? {})) {
      const dueTime = pending.dueTime ?? pending.dueTick ?? simulationNow(this._game);
      this._pending.set(personId, { ...pending, dueTime, dueTick: dueTime });
    }
  }

  _resolve(personId) {
    const p = this._pending.get(personId);
    if (!p) return;
    this._pending.delete(personId);
    const person = this._game.population?.getPerson?.(personId);
    const treatment = TREATMENT_BY_ID.get(p.treatmentId);
    if (!person || !treatment) return;
    if (!this._game.budgetSystem?.debit?.(treatment.cost, 'medical', { personId, treatmentId: treatment.id })) {
      bus.emit('story:entry', { simId: personId, text: `${person.name} non può pagare le cure mediche.`, cat: 'drama', category: 'drama' });
      return;
    }
    const resolved = this._game.healthSystem?.treat?.(personId, { resolve: treatment.resolves, drop: treatment.drop ?? 0.4 });
    bus.emit('health:treated', {
      personId, personName: person.name,
      treatmentId: treatment.id, cost: treatment.cost,
      resolved: !!treatment.resolves && !!resolved, auto: p.auto,
    });
    bus.emit('story:entry', {
      simId: personId,
      text: `${person.name} è stato curato (${treatment.label}, −§${treatment.cost})${treatment.resolves ? ' ed è guarito.' : '.'}`,
      cat: 'positive', category: 'positive',
    });
  }

  dispose() { this._off?.(); this._pending.clear(); }
}
