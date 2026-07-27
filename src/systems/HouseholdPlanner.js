import { bus } from '../core/EventBus.js';
import { HouseholdTaskAction } from '../ai/HouseholdTaskAction.js';
import { CookMealAction } from '../ai/CookMealAction.js';
import { SocialAction } from '../ai/SocialAction.js';
import { skillSystem } from './SkillSystem.js';

/**
 * HouseholdPlanner
 * ----------------
 * A rolling seven-day household plan.  The individual brains still decide how
 * to satisfy immediate needs; this system supplies the shared context they
 * cannot infer alone: protected money, shared-resource routines, room purpose,
 * responsibilities and a small backlog of household improvements.
 */
const HORIZON_DAYS       = 7;
const MIN_URGENCY        = 0.3;
const BUILD_COST         = 2500;
const BUILD_MIN_FUNDS    = 7500;
const PURCHASE_ALLOWANCE = 900;
const BASE_RESERVE       = 1000;
const RESERVE_PER_SIM    = 300;

const ACTIVITY_ROOM = {
  sleep: 'bedroom',
  eat: 'kitchen',
  cook: 'kitchen',
  bladder: 'bathroom',
  hygiene: 'bathroom',
  fun: 'living',
  social: 'living',
  comfort: 'living',
  study: 'living',
};

function householdSims(game) {
  return (game.sims ?? []).filter(sim =>
    !sim._isVisitor && (game.population?.isHouseholdMember?.(sim.id) ?? true));
}

function round(value, digits = 2) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export class HouseholdPlanner {
  constructor(game) {
    this._game = game;
    this._plans = 0;
    this._currentPlan = null;
    this._lastExecutedDay = -Infinity;
    this._assignments = [];
    this._taskSequence = 0;
    this._unsubscribers = [
      bus.on('clock:dayChanged', () => this.plan()),
      bus.on('household:dishesWashed', event =>
        this._verifyAssignment('household:dishesWashed', event)),
      bus.on('household:kitchenTidied', event =>
        this._verifyAssignment('household:kitchenTidied', event)),
      bus.on('food:cooked', event =>
        this._verifyAssignment('food:cooked', event)),
      bus.on('social:interaction', event =>
        this._verifyAssignment('social:interaction', event)),
      bus.on('household:objectRepaired', event =>
        this._verifyAssignment('household:objectRepaired', event)),
      bus.on('health:treated', event =>
        this._completeObjective('treat_illness', event.personId, event)),
      bus.on('sim:actionOutcome', event => this._recordTaskOutcome(event)),
    ];
  }

  get plansMade() { return this._plans; }
  get currentPlan() {
    if (!this._currentPlan) this.replan();
    return this._currentPlan;
  }
  get reserveTarget() { return this.currentPlan?.finances?.reserveTarget ?? BASE_RESERVE; }
  get discretionaryFunds() {
    return Math.max(0, (this._game.budgetSystem?.funds ?? 0) - this.reserveTarget);
  }
  get assignments() { return this._assignments.map(task => ({ ...task })); }

  /** Snapshot all state relevant to decisions beyond one Sim's current need. */
  observe() {
    const g = this._game;
    const sims = householdSims(g);
    const funds = g.budgetSystem?.funds ?? 0;
    const ill = (g.population?.householdMembers?.() ?? [])
      .filter(person => (person.health?.state ?? 'healthy') !== 'healthy' && !person.dead)
      .map(person => ({
        id: person.id,
        name: person.name,
        severity: person.health?.severity ?? 0.3,
      }));

    const pressures = {};
    for (const key of ['hunger', 'energy', 'bladder', 'hygiene', 'fun', 'social', 'comfort']) {
      const values = sims.map(sim => sim.needs?.get?.(key) ?? 100);
      pressures[key] = values.length
        ? Math.max(0, (100 - values.reduce((sum, value) => sum + value, 0) / values.length) / 100)
        : 0;
    }

    const rooms = (g.roomDetector?.rooms ?? []).map(room => ({
      id: room.id,
      type: room.type,
      size: room.size ?? room.tiles?.size ?? 0,
    }));
    const furniture = g.world?.furniture ?? [];
    const workingFurniture = furniture.filter(item => !item.broken);
    const capacity = {
      beds: workingFurniture.filter(item => /bed/.test(item.id)).length,
      food: workingFurniture
        .filter(item => item.id === 'fridge' || item.functionTags?.includes('food_storage')).length,
      bathrooms: workingFurniture.filter(item => /toilet|shower/.test(item.id)).length,
      leisure: workingFurniture.filter(item => item.roomTags?.includes('living')).length,
    };
    const careerProjectedDailyIncome = sims.reduce((total, sim) => {
      const info = g.careerSystem?.getInfo?.(sim.id);
      return total + (info?.career?.salaryPerDay ?? 0) * 5 / 7;
    }, 0);
    const cashFlow = g.budgetSystem?.summary?.(7, g.clock?.day ?? 0) ?? {
      avgDailyIncome: 0,
      avgDailyExpense: 0,
      transactionCount: 0,
      observedDays: 0,
      byReason: {},
      expenseProfiles: {},
    };
    const forecast = g.budgetSystem?.forecast?.(HORIZON_DAYS, g.clock?.day ?? 0) ?? null;
    // Sparse new games use contracted career income; after at least three
    // observed days, actual household cash-flow becomes authoritative.
    const projectedDailyIncome = cashFlow.observedDays >= 3
      ? cashFlow.avgDailyIncome
      : careerProjectedDailyIncome;
    const ambition = sims.length
      ? sims.reduce((sum, sim) => sum + Math.max(0, sim.personality?.ambitious ?? 0), 0) / sims.length
      : 0;

    return {
      sims,
      funds,
      ill,
      pressures,
      rooms,
      capacity,
      projectedDailyIncome,
      careerProjectedDailyIncome,
      cashFlow,
      forecast,
      ambition,
    };
  }

  /**
   * Immediate interventions remain executable by the systems that own them.
   * The long-term plan below sequences and budgets these candidates.
   */
  rank(snapshot = this.observe()) {
    const g = this._game;
    const out = [];
    const worstIll = snapshot.ill.slice().sort((a, b) => b.severity - a.severity)[0];
    if (worstIll) {
      const treatmentCost = this._historicalCost(snapshot, 'medical', 200);
      out.push({
        type: 'treat_illness',
        targetId: worstIll.id,
        urgency: Math.min(1, 0.5 + worstIll.severity * 0.5),
        cost: treatmentCost,
        essential: true,
        reason: `${worstIll.name} è malato/a (gravità ${(worstIll.severity * 100) | 0}%)`,
        exec: () => g.doctor?.book?.(worstIll.id),
      });
    }

    const buildReason = g.construction?._needReason?.();
    if (buildReason && snapshot.funds >= BUILD_MIN_FUNDS) {
      const constructionCost = this._historicalCost(snapshot, 'land_purchase', BUILD_COST);
      out.push({
        type: 'build_room',
        targetId: buildReason,
        urgency: 0.6 * (1 + snapshot.ambition * 0.3),
        cost: constructionCost,
        essential: buildReason === 'bathroom' || buildReason === 'bedroom',
        reason: buildReason === 'bathroom'
          ? 'la famiglia non ha abbastanza servizi igienici'
          : 'la famiglia non ha abbastanza letti',
        exec: () => g.construction?.build?.(buildReason),
      });
    }

    const [needKey, needPressure] = Object.entries(snapshot.pressures)
      .sort((a, b) => b[1] - a[1])[0] ?? [];
    if (needKey && needPressure > 0.4 && snapshot.funds > 600) {
      const purchaseCost = this._historicalCost(snapshot, 'autonomous_purchase', PURCHASE_ALLOWANCE);
      out.push({
        type: 'buy_object',
        targetId: needKey,
        urgency: needPressure * (1 + snapshot.ambition * 0.2),
        cost: purchaseCost,
        essential: ['hunger', 'energy', 'bladder', 'hygiene'].includes(needKey),
        reason: `bisogno "${needKey}" sotto pressione (${(needPressure * 100) | 0}%)`,
        exec: () => g.autonomousShopping?._considerPurchase?.({
          need: needKey,
          maxCost: Math.max(PURCHASE_ALLOWANCE, purchaseCost),
          planned: true,
          essential: ['hunger', 'energy', 'bladder', 'hygiene'].includes(needKey),
        }),
      });
    }

    const kitchenHygiene = g.world?.kitchenHygiene ?? 100;
    const hasSink = (g.world?.furniture ?? [])
      .some(item => !item.broken && item.functionTags?.includes('wash'));
    if (hasSink && kitchenHygiene < 70) {
      out.push({
        type: 'clean_kitchen',
        targetId: 'kitchen',
        urgency: (100 - kitchenHygiene) / 100,
        cost: 0,
        essential: kitchenHygiene < 35,
        delegated: true,
        reason: `cucina sporca (igiene ${kitchenHygiene | 0}%)`,
        exec: () => g.world?.washDishes?.(),
      });
    }

    const layout = g.layoutPlanner?.score?.();
    const issues = layout?.issues?.length ?? 0;
    if (issues > 0) {
      out.push({
        type: 'rearrange',
        targetId: 'house',
        urgency: Math.min(0.5, issues * 0.15),
        cost: 0,
        essential: false,
        reason: `layout migliorabile (${issues} problemi)`,
        exec: () => g.layoutPlanner?.autoRearrange?.(),
      });
    }

    return out.sort((a, b) => b.urgency - a.urgency);
  }

  /** Rebuild the rolling strategy without executing an intervention. */
  replan() {
    const day = this._game.clock?.day ?? 0;
    const snapshot = this.observe();
    const reserveTarget = this._calculateReserve(snapshot);
    let allocatable = Math.max(0, snapshot.funds - reserveTarget);
    const previous = new Map(
      (this._currentPlan?.objectives ?? []).map(objective => [
        `${objective.type}:${objective.targetId ?? ''}`,
        objective,
      ]),
    );

    const responsibilities = this._assignResponsibilities(snapshot.sims);
    this._refreshAssignments(snapshot, responsibilities);
    const routines = this._coordinateRoutines(snapshot.sims, snapshot.capacity);
    const candidates = this.rank(snapshot).filter(candidate => candidate.urgency >= MIN_URGENCY);
    const objectives = candidates.slice(0, 5).map((candidate, index) => {
      const key = `${candidate.type}:${candidate.targetId ?? ''}`;
      const prior = previous.get(key);
      const affordable = candidate.cost <= allocatable || candidate.essential;
      if (affordable) allocatable = Math.max(0, allocatable - candidate.cost);
      return {
        id: prior?.id ?? `${day}:${key}`,
        type: candidate.type,
        targetId: candidate.targetId ?? null,
        reason: candidate.reason,
        urgency: round(candidate.urgency),
        cost: candidate.cost,
        essential: candidate.essential,
        assignedSimId: this._responsibleFor(candidate.type, responsibilities),
        targetDay: prior?.targetDay ?? day + index,
        status: prior?.status === 'completed'
          ? 'completed'
          : ['in_progress', 'waiting'].includes(prior?.status)
            ? prior.status
            : affordable ? 'planned' : 'waiting_funds',
      };
    });

    this._currentPlan = {
      version: 3,
      generatedDay: day,
      horizonEndDay: day + HORIZON_DAYS,
      finances: {
        funds: snapshot.funds,
        reserveTarget,
        projectedIncome: Math.round(snapshot.projectedDailyIncome * HORIZON_DAYS),
        projectedExpenses: snapshot.forecast?.projectedExpenses
          ?? Math.round(snapshot.cashFlow.avgDailyExpense * HORIZON_DAYS),
        projectedNet: snapshot.forecast?.projectedNet
          ?? Math.round((snapshot.projectedDailyIncome - snapshot.cashFlow.avgDailyExpense) * HORIZON_DAYS),
        forecastConfidence: snapshot.forecast?.confidence ?? 0,
        basedOnTransactions: snapshot.cashFlow.transactionCount,
        actualAverageDailyIncome: round(snapshot.cashFlow.avgDailyIncome),
        actualAverageDailyExpense: round(snapshot.cashFlow.avgDailyExpense),
        spendingByReason: { ...snapshot.cashFlow.byReason },
        costProfiles: structuredClone(snapshot.cashFlow.expenseProfiles ?? {}),
        discretionaryBudget: Math.max(0, snapshot.funds - reserveTarget),
        allocatedBudget: objectives
          .filter(objective => objective.status === 'planned')
          .reduce((sum, objective) => sum + objective.cost, 0),
      },
      responsibilities,
      routines,
      calendar: this._buildCalendar(snapshot.sims, routines, responsibilities),
      roomPolicy: { ...ACTIVITY_ROOM },
      objectives,
      assignments: this.assignments,
    };

    this._applyPlan();
    bus.emit('household:planUpdated', { plan: this.snapshot() });
    return this._currentPlan;
  }

  /**
   * Replan once per day and execute at most one due intervention. Keeping the
   * backlog prevents several autonomous systems from spending the same budget.
   */
  plan() {
    const day = this._game.clock?.day ?? 0;
    this.replan();
    if (this._lastExecutedDay === day) return null;

    const ranked = this.rank();
    const due = this._currentPlan.objectives.filter(item =>
      ['planned', 'waiting'].includes(item.status) && item.targetDay <= day);
    for (const objective of due) {
      const candidate = ranked.find(item =>
        item.type === objective.type && (item.targetId ?? null) === objective.targetId);
      if (!candidate) {
        objective.status = 'obsolete';
        continue;
      }
      if (!this.canSpend(candidate.cost, candidate.essential ? 'essential' : 'planned')) {
        objective.status = 'waiting_funds';
        continue;
      }
      const assignment = candidate.delegated
        ? this._assignments.find(task =>
            task.type === candidate.type &&
            ['pending', 'waiting', 'in_progress', 'overdue'].includes(task.status))
        : null;
      const rawResult = candidate.delegated ? (assignment ? { status: 'started' } : null) : candidate.exec?.();
      const execution = this._normaliseExecutionResult(rawResult);
      if (execution.status === 'deferred') {
        objective.status = 'waiting';
        objective.failureReason = execution.reason;
        continue;
      }
      if (execution.status === 'failed') {
        objective.status = 'blocked';
        objective.failureReason = execution.reason;
        continue;
      }
      objective.status = execution.status === 'started' ? 'in_progress' : 'completed';
      objective.completedDay = execution.status === 'completed' ? day : null;
      this._lastExecutedDay = day;
      this._plans += 1;
      bus.emit('household:plan', {
        intervention: candidate.type,
        reason: candidate.reason,
        urgency: round(candidate.urgency),
        day,
        objectiveId: objective.id,
        assignedSimId: objective.assignedSimId,
        status: execution.status,
      });
      bus.emit('story:entry', {
        text: `🏠 Piano di famiglia: ${candidate.reason} → ${candidate.type}.`,
        cat: 'family',
        category: 'family',
      });
      return candidate;
    }
    return null;
  }

  _normaliseExecutionResult(result) {
    if (result === false) return { status: 'failed', reason: 'execution_rejected' };
    if (result == null) return { status: 'deferred', reason: 'service_unavailable' };
    if (typeof result === 'object' && ['started', 'completed', 'deferred', 'failed'].includes(result.status)) {
      return result;
    }
    if (typeof result === 'string') return { status: 'started', ref: result };
    return { status: 'completed' };
  }

  _completeObjective(type, targetId, evidence = {}) {
    const objective = this._currentPlan?.objectives?.find(item =>
      item.type === type && (targetId == null || item.targetId === targetId) &&
      ['planned', 'waiting', 'in_progress'].includes(item.status));
    if (!objective) return false;
    objective.status = 'completed';
    objective.completedDay = this._game.clock?.day ?? 0;
    objective.evidence = { ...evidence };
    return true;
  }

  /** Budget gate shared by shopping/crafting and future autonomous expenses. */
  canSpend(amount, purpose = 'discretionary') {
    if (amount <= 0) return true;
    const funds = this._game.budgetSystem?.funds ?? 0;
    if (purpose === 'essential') return funds >= amount;
    const committed = purpose === 'planned'
      ? 0
      : (this.currentPlan?.finances?.allocatedBudget ?? 0);
    return funds - amount >= this.reserveTarget + committed;
  }

  /**
   * Household context added to individual utility scores. It is deliberately a
   * modest bonus: a critical need still wins, while equivalent choices favour
   * the assigned task and the room intended for that activity.
   */
  scoreAffordance(sim, affordance) {
    const plan = this.currentPlan;
    if (!plan || !sim || !affordance) return 0;
    const responsibility = Object.entries(plan.responsibilities)
      .find(([, simId]) => simId === sim.id)?.[0];
    let score = 0;

    if (responsibility === 'cook' && (affordance.utility?.hunger ?? 0) > 0) score += 5;
    if (responsibility === 'care' && affordance.targetType === 'sim') score += 3;
    if (responsibility === 'maintain' &&
        ['clean', 'repair', 'wash', 'use_workbench'].some(token => affordance.verb?.includes(token))) score += 5;

    if (affordance.targetType === 'furniture') {
      const activity = this._activityFor(affordance);
      const desiredRoom = plan.roomPolicy[activity];
      const actualRoom = this._game.roomDetector
        ?.roomAt?.(affordance.target?.gx, affordance.target?.gz)?.type;
      if (desiredRoom && actualRoom === desiredRoom) score += 4;
      else if (desiredRoom && actualRoom && actualRoom !== desiredRoom) score -= 2;
    }
    return score;
  }

  snapshot() {
    return this._currentPlan ? structuredClone(this._currentPlan) : null;
  }

  _calculateReserve(snapshot) {
    const subsistence = BASE_RESERVE + snapshot.sims.length * RESERVE_PER_SIM;
    const lowIncomeBuffer = snapshot.projectedDailyIncome > 0
      ? snapshot.projectedDailyIncome * 2
      : snapshot.sims.length * 250;
    const observedExpenseBuffer = (snapshot.cashFlow?.avgDailyExpense ?? 0) * 3;
    return Math.round(Math.max(subsistence, lowIncomeBuffer, observedExpenseBuffer));
  }

  _historicalCost(snapshot, reason, fallback) {
    const profile = snapshot.cashFlow?.expenseProfiles?.[reason];
    if (!profile?.count) return fallback;
    // The last real price reacts to recent catalogue changes; the mean damps a
    // single unusually cheap/expensive transaction.
    return Math.round(profile.average * 0.65 + profile.last * 0.35);
  }

  /** Return the next due, executable assignment for one household member. */
  getAssignmentFor(sim) {
    if (!sim || sim._atWork || sim._outing || sim._isVisitor) return null;
    const snapshot = this.observe();
    const roles = this._currentPlan?.responsibilities ?? this._assignResponsibilities(snapshot.sims);
    this._refreshAssignments(snapshot, roles);
    this._markOverdue();
    const now = (this._game.clock?.day ?? 0) * 24 + (this._game.clock?.hour ?? 0);
    for (const task of this._assignments) {
      if (task.status === 'waiting' && (task.retryAfter == null || now >= task.retryAfter)) {
        task.status = 'pending';
        task.waitReason = null;
      }
    }
    // An in-progress task with an empty brain queue was interrupted externally
    // (mood crash, despawn/reload, player override). Make it retryable instead
    // of leaving a permanent phantom lock.
    for (const task of this._assignments) {
      if (task.assignedSimId === sim.id && task.status === 'in_progress') {
        task.status = 'pending';
        task.failureReason = 'interrupted';
        this._syncAssignmentsToPlan();
      }
    }
    return this._assignments
      .filter(task => task.assignedSimId === sim.id &&
        ['pending', 'overdue'].includes(task.status) &&
        (task.retryAfter == null ||
          (this._game.clock?.day ?? 0) * 24 + (this._game.clock?.hour ?? 0) >= task.retryAfter))
      .sort((a, b) =>
        b.urgency - a.urgency ||
        (a.deadlineDay * 24 + a.deadlineHour) - (b.deadlineDay * 24 + b.deadlineHour))[0] ?? null;
  }

  actionsForAssignment(sim, assignment) {
    const task = this._assignments.find(item => item.id === assignment?.id);
    if (!task || task.assignedSimId !== sim?.id ||
        !['pending', 'overdue'].includes(task.status)) return [];
    if (task.type === 'care_sick') {
      const target = (this._game.sims ?? []).find(member => member.id === task.targetId);
      if (!target || target._atWork || target._outing || target.mesh?.visible === false) {
        this._deferTask(task, 'target_temporarily_unavailable', 1);
        return [];
      }
    }
    task.status = 'in_progress';
    task.startedDay = this._game.clock?.day ?? 0;
    task.startedHour = this._game.clock?.hour ?? 0;
    task.attempts = (task.attempts ?? 0) + 1;
    this._syncAssignmentsToPlan();
    bus.emit('household:taskStarted', { ...task });
    let action;
    if (['clean_kitchen', 'tidy_kitchen', 'repair_object'].includes(task.type)) {
      action = new HouseholdTaskAction(sim, this._game.world, { ...task });
    } else if (task.type === 'prepare_meal') {
      const fridge = this._game.world?.furniture
        ?.find(item => item.id === 'fridge' && !item.broken) ?? null;
      action = new CookMealAction(sim, this._game.world, fridge);
    } else if (task.type === 'care_sick') {
      const target = (this._game.sims ?? []).find(member => member.id === task.targetId);
      if (target && !target._atWork && !target._outing) {
        action = new SocialAction(
          sim,
          target,
          this._game.world,
          task.attempts >= 2 ? 'offer_help' : 'comfort',
        );
      }
    }
    if (!action) {
      task.failureReason = 'task_target_unavailable';
      task.status = task.attempts >= 3 ? 'blocked' : 'pending';
      task.retryAfter = task.status === 'pending'
        ? (this._game.clock?.day ?? 0) * 24 + (this._game.clock?.hour ?? 0) + 0.5
        : null;
      this._syncAssignmentsToPlan();
      bus.emit(task.status === 'blocked' ? 'household:taskBlocked' : 'household:taskRetry', {
        ...task,
      });
      return [];
    }
    action._householdTaskId = task.id;
    return [action];
  }

  _refreshAssignments(snapshot, responsibilities) {
    const day = this._game.clock?.day ?? 0;
    const hour = this._game.clock?.hour ?? 0;
    const open = (type, targetId = null) => this._assignments.some(task =>
      task.type === type &&
      (targetId == null || task.targetId === targetId) &&
      ['pending', 'waiting', 'in_progress', 'overdue', 'blocked'].includes(task.status) &&
      (task.status !== 'blocked' || task.createdDay === day));
    const cooledDown = (type, hours, targetId = null) => {
      const latest = this._assignments
        .filter(task => task.type === type && task.status === 'completed' &&
          (targetId == null || task.targetId === targetId))
        .sort((a, b) =>
          (b.completedDay * 24 + b.completedHour) -
          (a.completedDay * 24 + a.completedHour))[0];
      return !latest ||
        (day * 24 + hour) - (latest.completedDay * 24 + latest.completedHour) >= hours;
    };

    const essentialIds = new Set(['fridge', 'stove', 'oven', 'toilet', 'shower', 'sink', 'bed']);
    const brokenObjects = (this._game.world?.furniture ?? [])
      .filter(item => item.broken)
      .sort((a, b) => Number(essentialIds.has(b.id)) - Number(essentialIds.has(a.id)));
    for (const item of brokenObjects) {
      if (open('repair_object', item.instanceId)) continue;
      const essential = essentialIds.has(item.id);
      this._createAssignment({
        type: 'repair_object',
        label: `Riparare ${item.label}`,
        assignedSimId: this._selectAssignee(
          'repair_object', snapshot, responsibilities.maintain, item.instanceId),
        targetId: item.instanceId,
        deadlineInHours: essential ? 2 : 8,
        urgency: essential ? 1 : 0.65,
      });
    }

    // Care is generated first and receives the highest urgency.
    const ill = snapshot.ill.slice().sort((a, b) => b.severity - a.severity)[0];
    const illSim = ill && (this._game.sims ?? []).find(sim =>
      sim.id === ill.id && !sim._atWork && !sim._outing);
    if (illSim && !open('care_sick', ill.id) && cooledDown('care_sick', 6, ill.id)) {
      let caregiverId = responsibilities.care ?? snapshot.sims[0]?.id ?? null;
      if (caregiverId === ill.id) {
        caregiverId = snapshot.sims.find(sim => sim.id !== ill.id)?.id ?? caregiverId;
      }
      this._createAssignment({
        type: 'care_sick',
        label: `Assistere ${ill.name}`,
        assignedSimId: this._selectAssignee('care_sick', snapshot, caregiverId, ill.id),
        targetId: ill.id,
        deadlineInHours: 4,
        urgency: Math.min(1, 0.65 + ill.severity * 0.3),
      });
    }

    // A household cook prepares a group meal before hunger becomes a crisis.
    const hungry = snapshot.sims.filter(sim => (sim.needs?.get?.('hunger') ?? 100) < 70);
    const mealWindow = (hour >= 6 && hour < 9) ||
      (hour >= 11 && hour < 14) ||
      (hour >= 17 && hour < 20);
    const hasFridge = (this._game.world?.furniture ?? [])
      .some(item => item.id === 'fridge' && !item.broken);
    if (snapshot.sims.length > 1 && (hungry.length >= 2 || (mealWindow && hungry.length >= 1)) && hasFridge &&
        !open('prepare_meal') && cooledDown('prepare_meal', 4)) {
      this._createAssignment({
        type: 'prepare_meal',
        label: 'Preparare un pasto di famiglia',
        assignedSimId: this._selectAssignee(
          'prepare_meal', snapshot, responsibilities.cook),
        deadlineInHours: 3,
        urgency: round(Math.min(0.9,
          hungry.reduce((sum, sim) => sum + (100 - sim.needs.get('hunger')) / 100, 0) /
          hungry.length + 0.25)),
      });
    }

    const dirty = (this._game.world?.dirtyDishes ?? 0) >= 2 ||
      (this._game.world?.kitchenHygiene ?? 100) < 82;
    const currentCleanTask = this._assignments.find(task =>
      task.type === 'clean_kitchen' &&
      ['pending', 'in_progress', 'overdue'].includes(task.status));
    if (currentCleanTask) {
      const hygiene = this._game.world?.kitchenHygiene ?? 100;
      const dishes = this._game.world?.dirtyDishes ?? 0;
      currentCleanTask.urgency = round(Math.min(1,
        (100 - hygiene) / 100 + Math.max(0, dishes - 1) * 0.05));
      if (hygiene < 40) {
        currentCleanTask.urgency = 1;
        const assigned = snapshot.sims.find(sim => sim.id === currentCleanTask.assignedSimId);
        const taskAge = day * 24 + hour -
          (currentCleanTask.createdDay * 24 + currentCleanTask.createdHour);
        if (currentCleanTask.status !== 'in_progress' &&
            (assigned?._atWork || assigned?._outing || taskAge >= 2)) {
          const replacement = snapshot.sims
            .filter(sim => !sim._atWork && !sim._outing)
            .sort((a, b) => {
              const safe = sim => {
                const needs = sim.needs?.getAll?.() ?? {};
                return Math.min(
                  needs.hunger ?? 100,
                  needs.energy ?? 100,
                  needs.bladder ?? 100,
                );
              };
              return safe(b) - safe(a);
            })[0];
          if (replacement && replacement.id !== currentCleanTask.assignedSimId) {
            const previousSimId = currentCleanTask.assignedSimId;
            currentCleanTask.assignedSimId = replacement.id;
            currentCleanTask.status = 'pending';
            currentCleanTask.retryAfter = null;
            currentCleanTask.reassignments = (currentCleanTask.reassignments ?? 0) + 1;
            bus.emit('household:taskReassigned', {
              ...currentCleanTask,
              previousSimId,
            });
          }
        }
      }
      this._syncAssignmentsToPlan();
    }
    const hasSink = (this._game.world?.furniture ?? [])
      .some(item => !item.broken && item.functionTags?.includes('wash'));
    if (dirty && hasSink && !open('clean_kitchen')) {
      const deadlineInHours = hour < 20 ? 20 - hour : 24 - hour + 20;
      this._createAssignment({
        type: 'clean_kitchen',
        label: 'Lavare i piatti',
        assignedSimId: this._selectAssignee(
          'clean_kitchen', snapshot, responsibilities.maintain, 'kitchen'),
        deadlineInHours,
        urgency: round((100 - (this._game.world?.kitchenHygiene ?? 100)) / 100),
      });
    }

    const clutter = this._game.world?.kitchenClutter ?? 0;
    const hasCounter = (this._game.world?.furniture ?? [])
      .some(item => !item.broken && item.functionTags?.includes('prep'));
    if (clutter >= 3 && hasCounter && !open('tidy_kitchen') && cooledDown('tidy_kitchen', 6)) {
      this._createAssignment({
        type: 'tidy_kitchen',
        label: 'Riordinare il piano di lavoro',
        assignedSimId: this._selectAssignee(
          'tidy_kitchen', snapshot, responsibilities.maintain, 'kitchen'),
        deadlineInHours: 10,
        urgency: round(Math.min(0.8, 0.3 + clutter * 0.06)),
      });
    }
  }

  _createAssignment({
    type,
    label,
    assignedSimId,
    targetId = null,
    deadlineInHours = 4,
    urgency = 0.5,
  }) {
    if (!assignedSimId) return null;
    const day = this._game.clock?.day ?? 0;
    const hour = this._game.clock?.hour ?? 0;
    const absoluteDeadline = day * 24 + hour + deadlineInHours;
    const task = {
      id: `task:${day}:${++this._taskSequence}:${type}`,
      type,
      label,
      assignedSimId,
      targetId,
      createdDay: day,
      createdHour: round(hour),
      deadlineDay: Math.floor(absoluteDeadline / 24),
      deadlineHour: round(absoluteDeadline % 24),
      status: 'pending',
      attempts: 0,
      evidence: null,
      failureReason: null,
      urgency: round(urgency),
    };
    this._assignments.push(task);
    if (this._assignments.length > 100) this._assignments.splice(0, this._assignments.length - 100);
    this._syncAssignmentsToPlan();
    bus.emit('household:taskAssigned', { ...task });
    return task;
  }

  _markOverdue() {
    const day = this._game.clock?.day ?? 0;
    const hour = this._game.clock?.hour ?? 0;
    for (const task of this._assignments) {
      if (!['pending', 'waiting', 'in_progress'].includes(task.status)) continue;
      if (day > task.deadlineDay || (day === task.deadlineDay && hour > task.deadlineHour)) {
        task.status = 'overdue';
        task.overdueAtDay = day;
        task.overdueAtHour = round(hour);
        this._syncAssignmentsToPlan();
        bus.emit('household:taskOverdue', { ...task });
      }
    }
  }

  _verifyAssignment(eventType, event = {}) {
    const actorId = event.simId ?? event.idA ?? null;
    const task = this._assignments.find(item =>
      item.id === event.taskId &&
      item.assignedSimId === actorId &&
      ['in_progress', 'overdue'].includes(item.status));
    if (!task) return false;
    const expectedEvent = {
      clean_kitchen: 'household:dishesWashed',
      tidy_kitchen: 'household:kitchenTidied',
      prepare_meal: 'food:cooked',
      care_sick: 'social:interaction',
      repair_object: 'household:objectRepaired',
    }[task.type];
    if (eventType !== expectedEvent) return false;
    if (task.type === 'repair_object' && event.instanceId !== task.targetId) return false;
    if (task.type === 'care_sick' &&
        (event.idA !== task.assignedSimId || event.idB !== task.targetId ||
         !['comfort', 'offer_help'].includes(event.type) || event.accepted === false)) return false;

    task.status = 'completed';
    task.completedDay = this._game.clock?.day ?? 0;
    task.completedHour = round(this._game.clock?.hour ?? 0);
    task.evidence = {
      event: eventType,
      simId: actorId,
      targetId: task.targetId,
      type: event.type ?? task.type,
      dishesBefore: event.dishesBefore ?? null,
      clutterBefore: event.clutterBefore ?? null,
      hygieneBefore: event.hygieneBefore ?? null,
      hygieneAfter: event.hygieneAfter ?? null,
      recipe: event.recipe ?? null,
      quality: event.quality ?? null,
      accepted: event.accepted ?? null,
      objectId: event.objectId ?? null,
      conditionBefore: event.conditionBefore ?? null,
      conditionAfter: event.conditionAfter ?? null,
      cost: event.cost ?? null,
    };
    const objective = this._currentPlan?.objectives?.find(item =>
      item.type === task.type && item.assignedSimId === task.assignedSimId);
    if (objective) {
      objective.status = 'completed';
      objective.completedDay = task.completedDay;
    }
    this._syncAssignmentsToPlan();
    bus.emit('household:taskCompleted', { ...task });
    bus.emit('story:entry', {
      text: `✅ Incarico completato: ${task.label}.`,
      simId: task.assignedSimId,
      cat: 'family',
      category: 'family',
    });
    return true;
  }

  _recordTaskOutcome(event = {}) {
    if (!event.taskId) return;
    const task = this._assignments.find(item => item.id === event.taskId);
    if (!task || task.status === 'completed') return;
    task.failureReason = event.status === 'failure'
      ? event.reason ?? 'failed'
      : 'verification_missing';
    task.status = task.attempts >= 3 ? 'blocked' : 'pending';
    task.retryAfter = task.status === 'pending'
      ? (this._game.clock?.day ?? 0) * 24 + (this._game.clock?.hour ?? 0) + 0.5
      : null;
    this._syncAssignmentsToPlan();
    bus.emit(task.status === 'blocked' ? 'household:taskBlocked' : 'household:taskRetry', {
      ...task,
    });
  }

  _deferTask(task, reason, hours = 0.5) {
    task.status = 'waiting';
    task.waitReason = reason;
    task.failureReason = null;
    task.retryAfter =
      (this._game.clock?.day ?? 0) * 24 + (this._game.clock?.hour ?? 0) + hours;
    this._syncAssignmentsToPlan();
    bus.emit('household:taskDeferred', { ...task });
  }

  _selectAssignee(type, snapshot, preferredId = null, targetId = null) {
    const now = (this._game.clock?.day ?? 0) * 24 + (this._game.clock?.hour ?? 0);
    const target = type === 'repair_object'
      ? this._game.world?.furniture?.find(item => item.instanceId === targetId)
      : (this._game.sims ?? []).find(item => item.id === targetId);
    const skill = {
      repair_object: 'handiness',
      prepare_meal: 'cooking',
      care_sick: 'charisma',
      clean_kitchen: 'handiness',
      tidy_kitchen: 'handiness',
    }[type];
    const candidates = snapshot.sims.filter(sim =>
      sim.id !== (type === 'care_sick' ? targetId : null));
    return candidates
      .map(sim => {
        const activeLoad = this._assignments.filter(task =>
          task.assignedSimId === sim.id &&
          ['pending', 'waiting', 'in_progress', 'overdue'].includes(task.status)).length;
        const recentLoad = this._assignments.filter(task =>
          task.assignedSimId === sim.id && task.status === 'completed' &&
          now - ((task.completedDay ?? 0) * 24 + (task.completedHour ?? 0)) <= 24).length;
        const needs = sim.needs?.getAll?.() ?? {};
        const safety = Math.min(
          needs.hunger ?? 100,
          needs.energy ?? 100,
          needs.bladder ?? 100,
        ) / 20;
        const skillScore = skill ? skillSystem.getLevel?.(sim, skill) ?? 0 : 0;
        const distance = target
          ? Math.abs((target.gx ?? sim.gx) - sim.gx) + Math.abs((target.gz ?? sim.gz) - sim.gz)
          : 0;
        const score =
          (sim.id === preferredId ? 3 : 0) +
          skillScore * 1.2 +
          safety -
          activeLoad * 4 -
          recentLoad * 1.25 -
          distance * 0.08 -
          (sim._atWork || sim._outing ? 100 : 0);
        return { sim, score };
      })
      .sort((a, b) => b.score - a.score)[0]?.sim.id ?? preferredId ?? snapshot.sims[0]?.id ?? null;
  }

  _assignResponsibilities(sims) {
    if (sims.length === 0) return {};
    const scorers = {
      budget: sim => (sim.personality?.ambitious ?? 0) + (sim.personality?.neurotic ?? 0) * 0.2,
      care: sim => (sim.personality?.nice ?? 0) + (sim.personality?.outgoing ?? 0) * 0.5,
      cook: sim => (sim.personality?.nice ?? 0) + (sim.personality?.ambitious ?? 0) * 0.3,
      maintain: sim => (sim.personality?.ambitious ?? 0) - (sim.personality?.playful ?? 0) * 0.2,
    };
    const roles = {};
    const used = new Map();
    for (const [role, scorer] of Object.entries(scorers)) {
      const chosen = sims.slice().sort((a, b) =>
        (scorer(b) - (used.get(b.id) ?? 0) * 0.75) -
        (scorer(a) - (used.get(a.id) ?? 0) * 0.75))[0];
      roles[role] = chosen?.id ?? null;
      if (chosen) used.set(chosen.id, (used.get(chosen.id) ?? 0) + 1);
    }
    return roles;
  }

  _responsibleFor(type, roles) {
    if (type === 'treat_illness') return roles.care;
    if (['clean_kitchen', 'tidy_kitchen', 'repair_object', 'rearrange', 'build_room'].includes(type)) {
      return roles.maintain;
    }
    if (type === 'buy_object') return roles.budget;
    return null;
  }

  _coordinateRoutines(sims, capacity) {
    const foodLanes = Math.max(1, capacity.food);
    const bathroomLanes = Math.max(1, capacity.bathrooms);
    const bedLanes = Math.max(1, capacity.beds);
    return Object.fromEntries(sims.map((sim, index) => [sim.id, {
      mealOffset: round((index % foodLanes) * 0.25 + Math.floor(index / foodLanes) * 0.35),
      hygieneOffset: round((index % bathroomLanes) * 0.3 + Math.floor(index / bathroomLanes) * 0.4),
      sleepOffset: round((index % bedLanes) * 0.2 + Math.floor(index / bedLanes) * 0.5),
      // Everyone shares an overlapping hour; unlike scarce fixtures, family
      // time becomes useful only when household members are present together.
      familyHour: 19,
    }]));
  }

  _buildCalendar(sims, routines, responsibilities) {
    return {
      horizonDays: HORIZON_DAYS,
      recurring: sims.flatMap(sim => {
        const routine = routines[sim.id] ?? {};
        return [
          {
            type: 'meal_window',
            simId: sim.id,
            assignedSimId: responsibilities.cook,
            hours: [7 + (routine.mealOffset ?? 0), 12 + (routine.mealOffset ?? 0), 18 + (routine.mealOffset ?? 0)],
            resource: 'food',
          },
          {
            type: 'hygiene_window',
            simId: sim.id,
            assignedSimId: sim.id,
            hour: 7.5 + (routine.hygieneOffset ?? 0),
            resource: 'bathroom',
          },
          {
            type: 'sleep_window',
            simId: sim.id,
            assignedSimId: sim.id,
            hour: 23 + (routine.sleepOffset ?? 0),
            resource: 'bed',
          },
        ];
      }).concat([
        {
          type: 'family_time',
          assignedSimIds: sims.map(sim => sim.id),
          hour: 19,
          resource: 'living',
        },
        {
          type: 'maintenance_review',
          assignedSimId: responsibilities.maintain,
          hour: 10,
          resource: 'house',
        },
      ]),
    };
  }

  _applyPlan() {
    const plan = this._currentPlan;
    this._game.scheduleSystem?.setHouseholdPlan?.(plan);
    for (const sim of householdSims(this._game)) {
      const roles = Object.entries(plan.responsibilities)
        .filter(([, simId]) => simId === sim.id)
        .map(([role]) => role);
      sim.brain?.setHouseholdDirective?.({
        roles,
        routine: plan.routines[sim.id] ?? {},
        roomPolicy: plan.roomPolicy,
        horizonEndDay: plan.horizonEndDay,
        assignments: this._assignments
          .filter(task => task.assignedSimId === sim.id &&
            ['pending', 'waiting', 'in_progress', 'overdue'].includes(task.status))
          .map(task => ({ ...task })),
      });
    }
  }

  _activityFor(affordance) {
    const utility = affordance.utility ?? {};
    if ((utility.energy ?? 0) > 0) return 'sleep';
    if ((utility.hunger ?? 0) > 0) return affordance.target?.id === 'fridge' ? 'cook' : 'eat';
    if ((utility.bladder ?? 0) > 0) return 'bladder';
    if ((utility.hygiene ?? 0) > 0) return 'hygiene';
    if ((utility.social ?? 0) > 0) return 'social';
    if ((utility.fun ?? 0) > 0) return 'fun';
    if ((utility.comfort ?? 0) > 0) return 'comfort';
    return affordance.target?.functionTags?.includes('study') ? 'study' : '';
  }

  _syncAssignmentsToPlan() {
    if (this._currentPlan) this._currentPlan.assignments = this.assignments;
  }

  serialise() {
    return {
      plans: this._plans,
      lastExecutedDay: this._lastExecutedDay,
      currentPlan: this._currentPlan,
      assignments: this._assignments,
      taskSequence: this._taskSequence,
    };
  }

  restore(data = {}) {
    this._plans = data.plans ?? 0;
    this._lastExecutedDay = data.lastExecutedDay ?? -Infinity;
    this._currentPlan = [2, 3].includes(data.currentPlan?.version) ? data.currentPlan : null;
    this._assignments = Array.isArray(data.assignments)
      ? data.assignments.slice(-100).map(task => ({ ...task }))
      : [];
    this._taskSequence = data.taskSequence ?? 0;
    if (this._currentPlan) this._applyPlan();
  }

  dispose() {
    for (const off of this._unsubscribers) off?.();
    this._unsubscribers = [];
  }
}
