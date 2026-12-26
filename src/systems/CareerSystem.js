import { bus } from '../core/EventBus.js';
import { ObjectRegistry } from './ObjectRegistry.js';
import { skillSystem } from './SkillSystem.js';

import { CAREERS } from '../config/careers.js';
import cfg from '../config/gameConfig.js';
export { CAREERS };

const CAREER_BY_ID = new Map(CAREERS.map(c => [c.id, c]));
const MAX_SKILL = 10;
const MAX_LEVEL = 10;
const SKILL_GAIN_PER_USE = 0.2;
const PROMOTION_PERFORMANCE = 100;
// Autonomous career switch: if a sim stays at the same level for this many
// game-days without a promotion, they reconsider their career.
const STAGNATION_DAYS  = 3;    // game-days at same level before reconsidering
const BASE_SWITCH_PROB = 0.08;
// Work stress (0..100). Jobs above STRESS_NEUTRAL push stress up each shift;
// calmer jobs let it drift down. High stress drains fun and can cause burnout.
const STRESS_NEUTRAL   = 0.35;
const STRESS_PER_SHIFT = 22;   // points per shift scaled by (career.stress - neutral)
const BURNOUT_STRESS   = 80;   // stress at/above which burnout can fire

// Object→skill mapping lives in ObjectRegistry (single source of truth).

export class CareerSystem {
  constructor(sims = [], clock = null, game = null) {
    this._sims = sims;
    this._clock = clock;
    this._game = game;
    this._data = new Map();

    for (const sim of sims) this._initSim(sim);

    this._unsubscribers = [];
    this._unsubscribers.push(bus.on('life:event', payload => this._handleLifeEvent(payload)));
    this._unsubscribers.push(bus.on('sim:objectUsed', ({ sim, objectType }) => {
      if (sim && objectType) this.gainSkillFromObject(sim, objectType);
    }));
    // Career boost: a global skill level-up in your career's field raises performance.
    this._unsubscribers.push(
      bus.on('skill:levelUp', ({ sim, skill, level }) => this._onSkillLevelUp(sim, skill, level))
    );
  }

  dispose() {
    for (const off of this._unsubscribers) off?.();
    this._unsubscribers = [];
  }

  _onSkillLevelUp(sim, skill, level) {
    const state = sim && this._data.get(sim.id);
    if (!state || state.careerId === 'unemployed') return;
    const career = this._career(state.careerId);
    if (!career || !(skill in (career.skillReq ?? {}))) return;
    state.performance = Math.min(PROMOTION_PERFORMANCE, state.performance + 10);
    bus.emit('story:entry', {
      text: `${sim.name}'s ${skill} (Lv.${level}) boosted their ${career.label} performance.`,
      cat: 'positive', category: 'positive',
    });
    if (state.performance >= PROMOTION_PERFORMANCE && state.level < MAX_LEVEL) {
      this._promote(sim, 'skill');
    }
  }

  update(_dt) {
    this._ensureSims();
    const hour = Number(this._clock?.hour ?? 0);
    const weekday = Number(this._clock?.weekday ?? 0);

    for (const sim of this._sims) {
      const state = this._data.get(sim.id);
      const career = state ? this._career(state.careerId) : null;
      if (!state || !career || career.id === 'unemployed') {
        if (sim) sim._atWork = false;
        // Look for work. Without this, unemployment was an absorbing state: the
        // whole career loop lives below this branch, and `_considerCareerChange`
        // is only reachable from `_endShift`, so a Sim who started unemployed
        // (the household creator's default), aged out of being a teen, quit, or
        // was fired stayed jobless for the rest of the game.
        if (state) this._seekWork(sim, state);
        continue;
      }

      if (!state.atWork && this._shouldCallInSick(sim)) {
        const health = this._healthState(sim);
        const illnessStartedAt = health?.startedAtTime ?? health?.startedAtTick;
        if (state._sickNotifiedAt !== illnessStartedAt) {
          state._sickNotifiedAt = illnessStartedAt ?? (this._clock?.day ?? 0);
          bus.emit('career:callInSick', { sim, career, illness: health?.illness ?? null });
        }
        continue;
      }

      const inShift = this._isInShift(career, weekday, hour);
      if (inShift && !state.atWork && this._canWork(sim)) this._startShift(sim, state, career);
      if (!inShift && state.atWork) this._endShift(sim, state, career);
    }
  }

  assign(simId, careerId) {
    const sim = this._findSim(simId);
    if (!sim) return false;
    return this.setCareer(sim, careerId);
  }

  joinCareer(simId, careerId) {
    return this.assign(simId, careerId);
  }

  switchCareer(simId, careerId) {
    const sim = this._findSim(simId);
    if (!sim) return false;
    return this._setCareer(sim, careerId, { mode: 'switch' });
  }

  quit(simId) {
    const sim = this._findSim(simId);
    if (!sim) return false;
    const state = this._data.get(sim.id) ?? this._initSim(sim);
    const oldCareer = this._career(state.careerId);
    state.careerId = 'unemployed';
    state.level = 1;
    state.performance = 50;
    state.daysWorked = 0;
    state.atWork = false;
    state._shiftStarted = false;
    sim._atWork = false;
    sim._offLotReason = null;
    this._game?.population?.setOuting?.(sim.id, {
      state: 'home', reason: null, destination: null, untilTick: 0,
    });
    bus.emit('career:quit', { simId: sim.id, sim, career: oldCareer?.label ?? 'Unemployed' });
    bus.emit('career:changed', { sim, career: this._career('unemployed') });
    return true;
  }

  setCareer(sim, careerId) {
    return this._setCareer(sim, careerId, { mode: 'assign' });
  }

  /** Only young-adults and older may work; babies/children/teens may not. */
  _canWork(sim) {
    const stage = this._game?.ageSystem?.getStage?.(sim);
    return stage == null || !['baby', 'child', 'teen'].includes(stage);
  }

  _setCareer(sim, careerId, { mode = 'assign' } = {}) {
    const career = this._career(careerId);
    if (!sim || !career) return false;
    // Minors can't hold a job — only 'unemployed' is allowed for teens/children.
    // They become employable automatically once they age up to young-adult.
    if (careerId !== 'unemployed' && !this._canWork(sim)) return false;
    const state = this._data.get(sim.id) ?? this._initSim(sim);
    const previousCareer = this._career(state.careerId) ?? this._career('unemployed');
    const wasUnemployed = state.careerId === 'unemployed';
    if (state.careerId === career.id) return true;

    // Entry into a career is open. Skill requirements gate
    // promotions/performance, not joining — see _performanceGain().
    // M9: education gives a head start — higher schooling starts at a higher
    // level and grants a small skill bump in the career's required fields.
    const education = this._game?.population?.getPerson?.(sim.id)?.education ?? 0;
    state.careerId = career.id;
    state.level = Math.min(MAX_LEVEL, 1 + Math.max(0, education - 1));
    state.performance = 50;
    state.daysWorked = 0;
    state._daysAtLevel = 0;
    state.atWork = false;
    state._shiftStarted = false;
    sim._atWork = false;
    sim._offLotReason = null;
    this._game?.population?.setOuting?.(sim.id, {
      state: 'home', reason: null, destination: null, untilTick: 0,
    });
    if (education > 1) {
      for (const skill of Object.keys(career.skillReq ?? {})) {
        skillSystem.gain(sim, skill, (education - 1) * 0.5);
      }
    }
    if (wasUnemployed || mode === 'assign') {
      bus.emit('career:assigned', { simId: sim.id, sim, careerId: career.id, previousCareerId: previousCareer?.id ?? null });
    } else {
      bus.emit('career:switched', { simId: sim.id, sim, fromCareer: previousCareer, toCareer: career });
    }
    bus.emit('career:changed', {
      sim,
      career,
      previousCareer,
      mode: wasUnemployed ? 'assigned' : mode === 'switch' ? 'switched' : 'changed',
    });
    this._recordCareerHistory(sim, wasUnemployed ? 'joined' : mode === 'switch' ? 'switched' : 'changed', career.id, state.level);
    return true;
  }

  getState(simId) {
    const state = this._data.get(simId);
    return state ? { ...state, skills: { ...state.skills } } : null;
  }

  remove(simId) {
    const sim = this._findSim(simId);
    if (sim) {
      sim._atWork = false;
      sim._offLotReason = null;
    }
    return this._data.delete(simId);
  }

  getCareerData(sim) {
    return sim ? this.getState(sim.id) : null;
  }

  getInfo(simId) {
    const sim = this._findSim(simId);
    const state = this._data.get(simId);
    if (!sim || !state) return null;
    const career = this._career(state.careerId) ?? this._career('unemployed');
    return {
      careerId: state.careerId,
      career: {
        ...career,
        requiredSkill: career.skillReq ?? {},
        salaryPerDay: this._salaryFor(career, state.level),
      },
      level: state.level,
      performance: state.performance,
      daysWorked: state.daysWorked,
      earnings: state.earnings,
      stress: Math.round(state.stress ?? 0),
      atWork: state.atWork,
      skills: skillSystem.getSkills(this._findSim(simId)) ?? {},
    };
  }

  gainSkill(sim, skill, amount = SKILL_GAIN_PER_USE) {
    skillSystem.gain(sim, skill, amount);
    const next = skillSystem.getLevel(sim, skill);
    bus.emit('career:skillGain', { sim, skill, value: next });
    return next;
  }

  gainSkillFromObject(sim, objectType) {
    const skill = ObjectRegistry.get(objectType)?.skill;
    if (!skill) return null;
    return this.gainSkill(sim, skill);
  }

  serialise() {
    const out = {};
    for (const [id, state] of this._data) {
      const { skills: _drop, ...rest } = state;  // skills live in SkillSystem
      out[id] = rest;
    }
    return out;
  }

  restore(data = {}) {
    this._data.clear();
    this._ensureSims();
    for (const [id, saved] of Object.entries(data || {})) {
      const sim = this._findSim(id);
      const state = {
        careerId: saved.careerId ?? 'unemployed',
        level: saved.level ?? 1,
        performance: saved.performance ?? 50,
        daysWorked: saved.daysWorked ?? 0,
        // Saves made before 0.3.0 use the old field name.
        earnings: saved.earnings ?? saved.simoleons ?? 0,
        stress: saved.stress ?? 0,
        atWork: saved.atWork ?? false,
        _shiftStarted: saved._shiftStarted ?? false,
        _sickNotifiedAt: saved._sickNotifiedAt ?? null,
        _daysAtLevel: saved._daysAtLevel ?? 0,
        _simId: id,
      };
      this._data.set(id, state);
      if (sim) {
        sim._atWork = state.atWork;
        if (state.atWork) sim._offLotReason = 'work';
      }
    }
  }

  _ensureSims() {
    for (const sim of this._sims) {
      if (!this._data.has(sim.id)) this._initSim(sim);
    }
  }

  _initSim(sim) {
    const state = {
      _simId: sim.id,
      careerId: 'unemployed',
      level: 1,
      performance: 50,
      daysWorked: 0,
      earnings: 0,
      stress: 0,
      atWork: false,
      _shiftStarted: false,
      _sickNotifiedAt: null,
      _daysAtLevel: 0,
    };
    this._data.set(sim.id, state);
    sim._atWork = false;
    return state;
  }

  _findSim(simId) {
    return this._sims.find(s => s.id === simId) ?? null;
  }

  /** Append a dated entry to a Sim's career history (M9 rich). Persisted on the person record. */
  _recordCareerHistory(sim, event, careerId, level) {
    const person = this._game?.population?.getPerson?.(sim.id);
    if (!person) return;
    if (!Array.isArray(person.careerHistory)) person.careerHistory = [];
    person.careerHistory.push({ event, careerId, level, day: this._clock?.day ?? 0 });
  }

  _career(careerId) {
    return CAREER_BY_ID.get(careerId) ?? null;
  }

  _isInShift(career, weekday, hour) {
    return (career.shifts ?? []).some(shift => {
      if (shift.day !== weekday) return false;
      return shift.start < shift.end
        ? hour >= shift.start && hour < shift.end
        : hour >= shift.start || hour < shift.end;
    });
  }

  _startShift(sim, state) {
    if (this._shouldCallInSick(sim)) return;
    state.atWork = true;
    state._shiftStarted = true;
    sim._atWork = true;
    sim._offLotReason = 'work';
    this._game?.population?.setOuting?.(sim.id, {
      state: 'work',
      reason: 'work',
      destination: this._career(state.careerId)?.label ?? 'work',
      untilTick: 0,
    });
    bus.emit('career:atWork', { simId: sim.id, sim, careerId: state.careerId });
    bus.emit('story:entry', {
      text: `${sim.name} left for work as ${this._career(state.careerId)?.label ?? 'worker'}.`,
      cat: 'family', category: 'family',
    });
  }

  _endShift(sim, state, career) {
    state.atWork = false;
    sim._atWork = false;
    sim._offLotReason = null;
    this._game?.population?.setOuting?.(sim.id, {
      state: 'home', reason: null, destination: null, untilTick: 0,
    });
    if (!state._shiftStarted) return;
    state._shiftStarted = false;

    const baseSalary = this._salaryFor(career, state.level);
    state.daysWorked += 1;
    state._daysAtLevel = (state._daysAtLevel ?? 0) + 1;

    // ── Work stress: net drift by career intensity, drains fun ──────────────
    const stressDelta = (career.stress - STRESS_NEUTRAL) * STRESS_PER_SHIFT;
    state.stress = Math.max(0, Math.min(100, (state.stress ?? 0) + stressDelta));
    sim.needs?.decay?.('fun', career.stress * 10);
    sim.needs?.restore?.('status', 12);

    // ── Career event: good/bad day affects performance and pay ──────────────
    let perfGain = this._performanceGain(state, career);
    let bonus = 0;
    const roll = Math.random();
    if (roll < 0.15) {
      bonus = Math.round(baseSalary * 0.5);
      perfGain += 5;
      bus.emit('story:entry', { simId: sim.id, text: `${sim.name} had a great day as ${career.label} (+◉${bonus} bonus).`, cat: 'positive', category: 'positive' });
    } else if (roll > 0.90) {
      perfGain = Math.max(0, perfGain - 8);
      sim.needs?.decay?.('fun', 6);
      bus.emit('story:entry', { simId: sim.id, text: `${sim.name} had a rough day at ${career.label}.`, cat: 'drama', category: 'drama' });
    }

    const salary = baseSalary + bonus;
    state.earnings += salary;
    state.performance = Math.min(PROMOTION_PERFORMANCE, state.performance + perfGain);

    bus.emit('career:salary', { simId: sim.id, sim, amount: salary });
    bus.emit('career:shiftEnd', { sim, simId: sim.id, career: career.label, salary, stress: Math.round(state.stress) });
    bus.emit('story:entry', {
      simId: sim.id,
      text: `${sim.name} finished a shift as ${career.label} and earned ◉${salary}.`,
      cat: 'positive',
      category: 'positive',
    });

    // ── Burnout: sustained high stress hits mood and pushes a job change ─────
    if (state.stress >= BURNOUT_STRESS && Math.random() < 0.3) {
      sim.needs?.decay?.('fun', 20);
      sim.emotions?.trigger?.('anger', 0.6);
      bus.emit('career:burnout', { simId: sim.id, sim, career: career.label, stress: Math.round(state.stress) });
      bus.emit('story:entry', { simId: sim.id, text: `${sim.name} is burning out as ${career.label}.`, cat: 'drama', category: 'drama' });
    }

    if (state.performance >= PROMOTION_PERFORMANCE && state.level < MAX_LEVEL) {
      this._promote(sim, 'performance');
    } else {
      this._considerCareerChange(sim, state);
    }
  }

  _performanceGain(state, career) {
    const requiredSkills = Object.entries(career.skillReq ?? {});
    if (requiredSkills.length === 0) return 8;
    const sim = this._findSim(state._simId);
    const bonus = requiredSkills.reduce((sum, [skill, min]) => {
      const level = sim ? skillSystem.getLevel(sim, skill) : (state.skills?.[skill] ?? 0);
      return sum + Math.max(0, level - min) * 2;
    }, 0);
    return 8 + bonus;
  }

  _salaryFor(career, level) {
    if (!career) return 0;
    return career.salaryBase + Math.max(0, level - 1) * career.salaryPerLevel;
  }

  /**
   * One job application per game-day, during daytime hours, for a Sim who is
   * unemployed but old enough to work. Ambition raises the odds; the career is
   * chosen by how far the Sim's existing skills go, not at random.
   *
   * @param {Sim} sim
   * @param {object} state  the Sim's career state
   * @returns {boolean} true if a job was taken this call
   */
  _seekWork(sim, state) {
    if (!sim || !this._canWork(sim)) return false;
    const [from, to] = cfg.careers?.jobSearchHours ?? [8, 18];
    const hour = Number(this._clock?.hour ?? 0);
    if (hour < from || hour >= to) return false;
    // One attempt per day, so the roll is a daily chance and not a per-tick one.
    const day = Number(this._clock?.day ?? 0);
    if (state._lastJobHunt === day) return false;
    state._lastJobHunt = day;

    const ambition = Math.max(0, sim.personality?.ambitious ?? 0);
    const chance = (cfg.careers?.jobSearchChancePerDay ?? 0.5) * (1 + ambition);
    if (Math.random() >= Math.min(1, chance)) return false;

    const pick = this._bestFittingCareer(sim);
    if (!pick || !this._setCareer(sim, pick.id, { mode: 'assign' })) return false;
    bus.emit('career:jobFound', { simId: sim.id, sim, careerId: pick.id, career: pick.label });
    bus.emit('story:entry', {
      simId: sim.id,
      text: `${sim.name} found work as ${pick.label}.`,
      cat: 'positive', category: 'positive',
    });
    return true;
  }

  /**
   * The career a Sim would apply to: entry is open (see `_setCareer`), so skill
   * fit is a preference rather than a gate — they go where what they already
   * know counts for most. The small random term keeps a whole household from
   * converging on the same job.
   */
  _bestFittingCareer(sim) {
    let best = null, bestScore = -Infinity;
    for (const career of CAREERS) {
      if (career.id === 'unemployed') continue;
      const reqs = Object.entries(career.skillReq ?? {});
      let score = reqs.length ? 0 : 0.5;      // unskilled work is always going
      for (const [skill, min] of reqs) {
        const level = skillSystem.getLevel?.(sim, skill) ?? 0;
        score += Math.min(level, min) - Math.max(0, min - level) * 0.5;
      }
      score += Math.random() * 0.75;
      if (score > bestScore) { bestScore = score; best = career; }
    }
    return best;
  }

  _considerCareerChange(sim, state) {
    if (state.level >= MAX_LEVEL) return;
    const stressed = (state.stress ?? 0) >= BURNOUT_STRESS;
    const stagnant = (state._daysAtLevel ?? 0) >= STAGNATION_DAYS;
    if (!stressed && !stagnant) return;
    const ambitious = sim.personality?.ambitious ?? 0;
    // Burnout multiplies the urge to leave; ambition drives stagnation-led moves.
    const prob = BASE_SWITCH_PROB * (1 + Math.max(0, ambitious)) * (stressed ? 3 : 1);
    if (Math.random() >= prob) return;
    const current = this._career(state.careerId);
    let options = CAREERS.filter(c => c.id !== 'unemployed' && c.id !== state.careerId);
    // When burning out, prefer a calmer job than the current one.
    if (stressed) {
      const calmer = options.filter(c => c.stress < (current?.stress ?? 1) - 0.1);
      if (calmer.length) options = calmer;
    }
    const next = options[Math.floor(Math.random() * options.length)];
    if (!next) return;
    this._setCareer(sim, next.id, { mode: 'switch' });
  }

  _promote(sim, source = 'system') {
    const state = this._data.get(sim.id);
    if (!state || state.careerId === 'unemployed' || state.level >= MAX_LEVEL) return false;
    const career = this._career(state.careerId);
    const oldLevel = state.level;
    state.level += 1;
    state.performance = 50;
    state._daysAtLevel = 0;
    const salary = this._salaryFor(career, state.level);
    sim.needs?.restore?.('status', 20);
    bus.emit('career:promoted', { sim, career: career.label, oldLevel, newLevel: state.level, salary, source });
    bus.emit('career:levelUp', { simId: sim.id, careerId: state.careerId, newLevel: state.level });
    this._recordCareerHistory(sim, 'promoted', state.careerId, state.level);
    bus.emit('story:entry', {
      text: `${sim.name} was promoted to ${career.label} Lv.${state.level}.`,
      cat: 'positive',
      category: 'positive',
    });
    return true;
  }

  _fire(sim) {
    const state = this._data.get(sim.id);
    if (!state || state.careerId === 'unemployed') return false;
    const career = this._career(state.careerId);
    state.careerId = 'unemployed';
    state.level = 1;
    state.performance = 50;
    state.daysWorked = 0;
    state.atWork = false;
    sim._atWork = false;
    sim.needs?.decay?.('status', 20);
    bus.emit('career:fired', { sim, career: career.label });
    bus.emit('career:changed', { sim, career: this._career('unemployed') });
    bus.emit('story:entry', {
      text: `${sim.name} was fired from ${career.label}.`,
      cat: 'drama',
      category: 'drama',
    });
    return true;
  }

  _handleLifeEvent(payload = {}) {
    const sim = payload.sim ?? this._findSim(payload.simId);
    if (!sim) return;
    if (payload.type === 'elder' && Math.random() < 0.08) this._fire(sim);
  }

  _shouldCallInSick(sim) {
    const health = this._healthState(sim);
    return health?.state === 'ill' && (health.severity ?? 0) > 0.5;
  }

  _healthState(sim) {
    return this._game?.healthSystem?.getState?.(sim.id) ?? null;
  }
}
