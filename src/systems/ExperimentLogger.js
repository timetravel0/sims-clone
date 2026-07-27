import { bus } from '../core/EventBus.js';
import { simulationNow } from '../core/SimulationTime.js';

const NEGATIVE_TYPES = new Set(['argue', 'insult', 'confront', 'avoid', 'reject_flirt']);

// High-churn AI/debug events. They stay in the in-memory `_events` buffer (which
// powers the live dashboard) but are NOT written to SQLite: in real saves they
// were ~87% of all rows and ~80% of the event-log bytes, with little analytical
// value, bloating the DB and every whole-file flush.
const SKIP_PERSIST = new Set([
  'sim:action',
  'sim:actionOutcome',
  'relationship:graphChanged',
  'wellbeing:evaluated',
]);
const SOCIAL_INTERACTION_TYPES = new Set([
  'chat', 'joke', 'compliment', 'hug', 'argue', 'insult', 'apologize', 'forgive',
  'confront', 'avoid', 'ask_help', 'offer_help', 'comfort', 'gossip', 'flirt',
  'reject_flirt',
]);

const EVENTS = [
  'social:interaction',
  'social:update',
  'visitor:scheduled',
  'visitor:arriving',
  'visitor:doorbell',
  'visitor:invited',
  'visitor:rejected',
  'visitor:noAnswer',
  'visitor:entered',
  'visitor:leaving',
  'visitor:left',
  'visitor:visitEnded',
  'offlot:stateChanged',
  'offlot:visitIntent',
  'offlot:relationshipDrift',
  'offlot:incident',
  'health:ill',
  'health:recover',
  'health:stateChanged',
  'family:childBorn',
  'family:partnerChanged',
  'career:assigned',
  'career:switched',
  'career:quit',
  'career:callInSick',
  'household:purchase',
  'household:purchaseFailed',
  'household:taskAssigned',
  'household:taskStarted',
  'household:taskCompleted',
  'household:taskOverdue',
  'household:taskBlocked',
  'household:taskReassigned',
  'household:taskDeferred',
  'household:objectBroken',
  'household:objectRepaired',
  'wellbeing:evaluated',
  'mood:change',
  'emotion:triggered',
  'life:event',
  'god:action',
  'relationship:graphChanged',
  'need:crisis',
  'sim:action',
  'sim:actionOutcome',
  'sim:actionFailed',
  'sim:actionCancelled',
  'resource:waitStarted',
  'resource:waitEnded',
  'goal:created',
  'goal:completed',
  'goal:failed',
];

export class ExperimentLogger {
  static handles(type) {
    return EVENTS.includes(type);
  }

  constructor(game = null) {
    this._game = game;
    this._tick = 0;
    this._events = [];
    this._runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this._relSnapshotTimer = 0;
    this._relSnapshotInterval = 300;
    this._unsubscribers = EVENTS.map(type =>
      bus.on(type, payload => this.record(type, payload))
    );
  }

  update(dt) {
    this._tick += 1;
    this._lastDt = dt;
    this._relSnapshotTimer += dt;
    if (this._relSnapshotTimer >= this._relSnapshotInterval) {
      this._relSnapshotTimer = 0;
      this._persistRelationshipSnapshot();
    }
  }

  record(type, payload = {}) {
    const clock = this._game?.clock ?? {};
    const base = {
      tick:    this._tick,
      simHour: Number(clock.hour ?? 0).toFixed(2),
      simDay:  clock.day ?? 0,
      weekday: clock.weekday ?? 0,
      type,
    };
    let row;
    if (type === 'social:interaction') {
      // Standardised social-event schema (Social Core 2.0)
      row = {
        ...base,
        eventId:            payload.eventId ?? `e_${this._tick}`,
        actorId:            payload.idA ?? '',
        targetId:           payload.idB ?? '',
        actorName:          payload.nameA ?? '',
        targetName:         payload.nameB ?? '',
        interactionType:    payload.type ?? '',
        accepted:           payload.accepted === true,
        location:           payload.location ?? '',
        isPublic:           payload.isPublic === true,
        witnesses:          Array.isArray(payload.witnesses) ? payload.witnesses.length : 0,
        relationshipBefore: payload.relationshipBefore ?? '',
        relationshipAfter:  payload.relationshipAfter ?? '',
        dominantMotive:     payload.dominantMotive ?? '',
        activeGoal:         payload.activeGoal ?? '',
        delta:              payload.delta ?? 0,
      };
    } else if (type === 'social:update') {
      row = {
        ...base,
        type: 'social:legacy',
        eventId: payload.eventId ?? `sl_${this._tick}_${this._events.length}`,
        actorId: payload.idA ?? payload.actorId ?? '',
        targetId: payload.idB ?? payload.targetId ?? '',
        interactionType: SOCIAL_INTERACTION_TYPES.has(payload.type) ? payload.type : '',
        score: payload.score ?? '',
        delta: payload.delta ?? '',
      };
    } else if (type.startsWith('visitor:')) {
      row = {
        ...base,
        eventId: payload.eventId ?? `v_${this._tick}_${this._events.length}`,
        visitorId: payload.visitorId ?? payload.personId ?? '',
        visitorName: payload.visitorName ?? '',
        hostId: payload.hostId ?? '',
        hostName: payload.hostName ?? '',
        reason: payload.reason ?? '',
        state: payload.state ?? '',
        outcome: payload.outcome ?? '',
        accepted: payload.invited === true || payload.accepted === true,
        entryPointId: payload.entryPointId ?? '',
        duration: payload.duration ?? 0,
        relationshipBefore: payload.relationshipBefore ?? '',
        relationshipAfter: payload.relationshipAfter ?? '',
        payload: this._simple(payload.socialSummary ?? payload.payload ?? ''),
      };
    } else if (type.startsWith('offlot:')) {
      row = {
        ...base,
        eventId: payload.eventId ?? `o_${this._tick}_${this._events.length}`,
        personId: payload.personId ?? '',
        personName: payload.personName ?? '',
        hostId: payload.hostId ?? '',
        hostName: payload.hostName ?? '',
        state: payload.state ?? '',
        previous: payload.previous ?? '',
        reason: payload.reason ?? '',
        delta: payload.delta ?? '',
        severity: payload.severity ?? '',
        cause: payload.cause ?? '',
        illness: payload.illness ?? '',
      };
    } else if (type.startsWith('health:')) {
      row = {
        ...base,
        eventId: payload.eventId ?? `hl_${this._tick}_${this._events.length}`,
        personId: payload.personId ?? '',
        personName: payload.personName ?? '',
        previous: payload.previous ?? '',
        state: payload.state ?? '',
        illness: payload.illness ?? '',
        severity: payload.severity ?? '',
        cause: payload.cause ?? '',
        location: payload.location ?? '',
        treatmentId: payload.treatmentId ?? '',
        cost: payload.cost ?? 0,
        resolved: payload.resolved === true,
      };
    } else if (type.startsWith('family:')) {
      row = {
        ...base,
        eventId: payload.eventId ?? `f_${this._tick}_${this._events.length}`,
        personId: payload.personId ?? payload.childId ?? '',
        personName: payload.personName ?? payload.childName ?? '',
        partnerId: payload.partnerId ?? '',
        childId: payload.childId ?? '',
        parentAId: payload.parentAId ?? '',
        parentBId: payload.parentBId ?? '',
        householdId: payload.householdId ?? '',
        oldPartnerId: payload.oldPartnerId ?? payload.oldPartnerIdA ?? '',
      };
    } else if (type.startsWith('career:')) {
      row = {
        ...base,
        eventId: payload.eventId ?? `c_${this._tick}_${this._events.length}`,
        simId: payload.simId ?? payload.sim?.id ?? '',
        simName: payload.sim?.name ?? payload.simName ?? '',
        careerId: payload.careerId ?? payload.career?.id ?? '',
        career: payload.career?.label ?? payload.career ?? '',
        previousCareerId: payload.previousCareerId ?? payload.previousCareer?.id ?? '',
        fromCareer: payload.fromCareer?.label ?? payload.fromCareer ?? '',
        toCareer: payload.toCareer?.label ?? payload.toCareer ?? '',
        mode: payload.mode ?? '',
        amount: payload.amount ?? '',
        illness: payload.illness ?? '',
      };
    } else if (type.startsWith('household:purchase')) {
      row = {
        ...base,
        eventId: payload.eventId ?? `h_${this._tick}_${this._events.length}`,
        buyerId: payload.buyerId ?? '',
        buyerName: payload.buyerName ?? '',
        objectId: payload.objectId ?? '',
        objectLabel: payload.objectLabel ?? '',
        cost: payload.cost ?? 0,
        gx: payload.gx ?? '',
        gz: payload.gz ?? '',
        reasonNeed: payload.reasonNeed ?? payload.reason ?? '',
        score: payload.score ?? '',
        fundsAfter: payload.fundsAfter ?? '',
      };
    } else if (type.startsWith('household:object')) {
      row = {
        ...base,
        instanceId: payload.instanceId ?? '',
        objectId: payload.objectId ?? '',
        label: payload.label ?? '',
        simId: payload.simId ?? '',
        taskId: payload.taskId ?? '',
        source: payload.source ?? '',
        conditionBefore: payload.conditionBefore ?? '',
        conditionAfter: payload.conditionAfter ?? '',
        uses: payload.uses ?? 0,
        cost: payload.cost ?? payload.repairCost ?? 0,
      };
    } else if (type.startsWith('household:task')) {
      row = {
        ...base,
        taskId: payload.id ?? payload.taskId ?? '',
        taskType: payload.type ?? '',
        label: payload.label ?? '',
        simId: payload.assignedSimId ?? payload.simId ?? '',
        targetId: payload.targetId ?? '',
        status: payload.status ?? '',
        attempts: payload.attempts ?? 0,
        deadlineDay: payload.deadlineDay ?? '',
        deadlineHour: payload.deadlineHour ?? '',
        failureReason: payload.failureReason ?? '',
      };
    } else if (type === 'wellbeing:evaluated') {
      row = {
        ...base,
        eventId: payload.eventId ?? `w_${this._tick}_${this._events.length}`,
        simId: payload.simId ?? '',
        selfScore: payload.self?.score ?? '',
        familyScore: payload.family?.score ?? '',
        ownDrive: payload.ownDrive ?? '',
        familyDrive: payload.familyDrive ?? '',
        dominant: payload.dominant ?? '',
        mood: payload.self?.mood ?? '',
      };
    } else if (SOCIAL_INTERACTION_TYPES.has(type) || SOCIAL_INTERACTION_TYPES.has(payload.type)) {
      row = {
        ...base,
        type: 'social:legacy',
        eventId: payload.eventId ?? `sl_${this._tick}_${this._events.length}`,
        actorId: payload.idA ?? payload.actorId ?? '',
        targetId: payload.idB ?? payload.targetId ?? '',
        interactionType: SOCIAL_INTERACTION_TYPES.has(type) ? type : payload.type,
        score: payload.score ?? '',
        delta: payload.delta ?? '',
      };
    } else {
      row = { ...this._sanitize(payload), ...base };
    }
    this._events.push(row);
    if (this._events.length > 20000) this._events.shift();
    this._appendPersistent(row);
  }

  _appendPersistent(row) {
    if (SKIP_PERSIST.has(row.type)) return;   // kept in-memory only (see SKIP_PERSIST)
    try {
      const adapter = this._game?._saveLoad?._adapter;
      void adapter?.appendEvent?.(this._runId, row);
    } catch { /* event persistence is best-effort */ }
  }

  async queryPersistedEvents(filters = {}) {
    return this._game?._saveLoad?._adapter?.queryEvents?.(this._runId, filters) ?? [];
  }

  async persistedRunComparison(runIds = null) {
    const adapter = this._game?._saveLoad?._adapter;
    if (!adapter?.compareRuns) return [];
    const ids = runIds ?? await adapter.listRunIds?.() ?? [this._runId];
    return adapter.compareRuns(ids);
  }

  async persistedRelationshipSnapshots(filters = {}) {
    return this._game?._saveLoad?._adapter?.queryRelationshipSnapshots?.(this._runId, filters) ?? [];
  }

  _persistRelationshipSnapshot() {
    try {
      const adapter = this._game?._saveLoad?._adapter;
      if (!adapter?.saveRelationshipSnapshot || !this._game?.socialDynamics) return;
      const people = this._game.population?.allPeople?.() ?? this._game.sims ?? [];
      const rows = [];
      for (const from of people) {
        for (const to of people) {
          if (!from?.id || !to?.id || from.id === to.id) continue;
          rows.push({
            fromId: from.id,
            toId: to.id,
            affinity: Math.round(this._game.socialDynamics.affinity(from.id, to.id)),
            dims: this._game.socialDynamics.snapshot(from.id, to.id),
          });
        }
      }
      if (rows.length) void adapter.saveRelationshipSnapshot(this._runId, this._tick, rows);
    } catch { /* relationship snapshots are best-effort */ }
  }

  // ── Analysis helpers (Social Core 2.0) ──────────────────────────────────────

  _socialRows() { return this._events.filter(e => e.type === 'social:interaction'); }
  _visitorRows() { return this._events.filter(e => e.type?.startsWith?.('visitor:')); }
  _offLotRows() { return this._events.filter(e => e.type?.startsWith?.('offlot:')); }
  _wellbeingRows() { return this._events.filter(e => e.type === 'wellbeing:evaluated'); }
  _needRows() { return this._events.filter(e => e.type === 'need:crisis'); }

  /** Per-Sim aggregate: interactions initiated, acceptance rate, motive mix. */
  summaryBySim() {
    const out = {};
    for (const e of this._socialRows()) {
      const s = out[e.actorId] ??= { simId: e.actorId, name: e.actorName, total: 0, accepted: 0, positive: 0, negative: 0, motives: {} };
      s.total++;
      if (e.accepted) s.accepted++;
      if (NEGATIVE_TYPES.has(e.interactionType)) s.negative++; else s.positive++;
      if (e.dominantMotive) s.motives[e.dominantMotive] = (s.motives[e.dominantMotive] ?? 0) + 1;
    }
    for (const s of Object.values(out)) s.acceptanceRate = s.total ? +(s.accepted / s.total).toFixed(2) : 0;
    return out;
  }

  /** Per-unordered-pair aggregate. */
  summaryByPair() {
    const out = {};
    for (const e of this._socialRows()) {
      const key = [e.actorId, e.targetId].sort().join('|');
      const p = out[key] ??= { pair: key, names: `${e.actorName}/${e.targetName}`, total: 0, accepted: 0, negative: 0, lastRelationship: '' };
      p.total++;
      if (e.accepted) p.accepted++;
      if (NEGATIVE_TYPES.has(e.interactionType)) p.negative++;
      if (e.relationshipAfter !== '') p.lastRelationship = e.relationshipAfter;
    }
    return out;
  }

  /** Ordered timeline of interactions between two Sims (either direction). */
  relationshipTimeline(pair = []) {
    const [a, b] = pair;
    return this._socialRows()
      .filter(e => (e.actorId === a && e.targetId === b) || (e.actorId === b && e.targetId === a))
      .map(e => ({
        tick: e.tick, simDay: e.simDay, actorId: e.actorId, targetId: e.targetId,
        interactionType: e.interactionType, accepted: e.accepted,
        relationshipAfter: e.relationshipAfter, dominantMotive: e.dominantMotive,
      }));
  }

  summaryByVisitor() {
    const out = {};
    for (const e of this._visitorRows()) {
      const id = e.visitorId || 'unknown';
      const s = out[id] ??= { visitorId: id, name: e.visitorName || id, total: 0, accepted: 0, rejected: 0, noAnswer: 0, duration: 0 };
      if (e.type === 'visitor:visitEnded') {
        s.total++;
        if (e.outcome === 'accepted' || e.accepted) s.accepted++;
        if (e.outcome === 'rejected') s.rejected++;
        if (e.outcome === 'no_answer') s.noAnswer++;
        s.duration += Number(e.duration || 0);
      }
    }
    for (const s of Object.values(out)) {
      s.acceptanceRate = s.total ? +(s.accepted / s.total).toFixed(2) : 0;
      s.averageDuration = s.total ? +(s.duration / s.total).toFixed(1) : 0;
    }
    return out;
  }

  summaryByVisitReason() {
    const out = {};
    for (const e of this._visitorRows().filter(r => r.type === 'visitor:visitEnded')) {
      const key = e.reason || 'unknown';
      const s = out[key] ??= { reason: key, total: 0, accepted: 0, rejected: 0, noAnswer: 0, duration: 0 };
      s.total++;
      if (e.outcome === 'accepted' || e.accepted) s.accepted++;
      if (e.outcome === 'rejected') s.rejected++;
      if (e.outcome === 'no_answer') s.noAnswer++;
      s.duration += Number(e.duration || 0);
    }
    return out;
  }

  visitTimeline(visitorId) {
    return this._visitorRows().filter(e => !visitorId || e.visitorId === visitorId);
  }

  wellbeingTimeline(simId = null) {
    return this._wellbeingRows().filter(e => !simId || e.simId === simId);
  }

  externalSocialityMetrics() {
    const visits = this._visitorRows().filter(e => e.type === 'visitor:visitEnded');
    const accepted = visits.filter(e => e.outcome === 'accepted' || e.accepted).length;
    const rejected = visits.filter(e => e.outcome === 'rejected').length;
    const noAnswer = visits.filter(e => e.outcome === 'no_answer').length;
    const durations = visits.map(e => Number(e.duration || 0)).filter(n => n > 0);
    const socialRows = this._socialRows();
    const population = this._game?.population;
    const externalIds = new Set(population?.allPeople?.().filter(p => p.role !== 'household').map(p => p.id) ?? []);
    const externalInteractions = socialRows.filter(e => externalIds.has(e.actorId) || externalIds.has(e.targetId)).length;
    const byVisitor = this.summaryByVisitor();
    const byHost = {};
    for (const e of visits) if (e.hostId) byHost[e.hostId] = (byHost[e.hostId] ?? 0) + 1;
    const maxKey = obj => Object.entries(obj).sort((a, b) => (b[1].total ?? b[1]) - (a[1].total ?? a[1]))[0]?.[0] ?? '';
    return {
      totalVisits: visits.length,
      visitAcceptanceRate: visits.length ? +(accepted / visits.length).toFixed(2) : 0,
      rejectedVisits: rejected,
      noAnswerVisits: noAnswer,
      averageVisitDuration: durations.length ? +(durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1) : 0,
      externalInteractionRate: socialRows.length ? +(externalInteractions / socialRows.length).toFixed(2) : 0,
      outsideNetworkSize: externalIds.size,
      mostFrequentVisitor: byVisitor[maxKey(byVisitor)]?.name ?? '',
      mostRejectedVisitor: Object.values(byVisitor).sort((a, b) => b.rejected - a.rejected)[0]?.name ?? '',
      mostVisitedHost: byHost[maxKey(byHost)] ? (this._game?.sims?.find(s => s.id === maxKey(byHost))?.name ?? maxKey(byHost)) : '',
    };
  }

  simulationHealthMetrics() {
    const needs = this._needRows();
    const byNeed = {};
    const bySim = {};
    for (const e of needs) {
      if (e.need) byNeed[e.need] = (byNeed[e.need] ?? 0) + 1;
      const key = e.simName || e.simId || 'unknown';
      bySim[key] = (bySim[key] ?? 0) + 1;
    }
    const visits = this.activeVisitorDiagnostics();
    const offlot = this._offLotRows().filter(e => e.type === 'offlot:stateChanged');
    const social = this._socialRows();
    const accepted = social.filter(e => e.accepted).length;
    const negative = social.filter(e => NEGATIVE_TYPES.has(e.interactionType)).length;
    return {
      needCrises: needs.length,
      needCrisesByNeed: byNeed,
      topNeedCrisisSim: Object.entries(bySim).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
      activeVisitors: visits.active,
      stuckVisitors: visits.stuck,
      offLotTransitions: offlot.length,
      offLotTransitionsPerPerson: this._game?.population?.offLotPeople?.().length
        ? +(offlot.length / this._game.population.offLotPeople().length).toFixed(1)
        : 0,
      socialAcceptanceRate: social.length ? +(accepted / social.length).toFixed(2) : 0,
      negativeSocialRate: social.length ? +(negative / social.length).toFixed(2) : 0,
      legacySocialEvents: this._events.filter(e => e.type === 'social:legacy').length,
    };
  }

  activeVisitorDiagnostics() {
    const active = this._game?.visitorSystem?.activeVisits?.() ?? [];
    const tick = simulationNow(this._game);
    const stuck = active.filter(v =>
      (v.leaveByTick && tick > v.leaveByTick + 120) ||
      (v.arrivalTick && tick - v.arrivalTick > 540)
    );
    return { active: active.length, stuck: stuck.length };
  }

  clear() {
    this._events = [];
  }

  dispose() {
    for (const off of this._unsubscribers) off();
    this._unsubscribers = [];
  }

  serialise() {
    return {
      tick: this._tick,
      runId: this._runId,
      relSnapshotTimer: this._relSnapshotTimer,
      events: this._events,
    };
  }

  restore(data = {}) {
    this._tick = data.tick ?? 0;
    this._runId = data.runId ?? this._runId;
    this._relSnapshotTimer = data.relSnapshotTimer ?? 0;
    this._events = Array.isArray(data.events) ? data.events.slice(-20000) : [];
  }

  toJSON() {
    return JSON.stringify(this._events, null, 2);
  }

  toCSV() {
    if (this._events.length === 0) return 'tick,simHour,type\n';
    const keys = Array.from(this._events.reduce((set, row) => {
      Object.keys(row).forEach(key => set.add(key));
      return set;
    }, new Set(['tick', 'simHour', 'type'])));
    return [
      keys.join(','),
      ...this._events.map(row => keys.map(key => this._csv(row[key])).join(',')),
    ].join('\n');
  }

  downloadJSON(filename = 'experiment-log.json') {
    this._download(filename, this.toJSON(), 'application/json');
  }

  downloadCSV(filename = 'experiment-log.csv') {
    this._download(filename, this.toCSV(), 'text/csv');
  }

  get events() {
    return this._events;
  }

  _sanitize(payload) {
    const out = {};
    for (const [key, value] of Object.entries(payload || {})) {
      if (value == null || ['string', 'number', 'boolean'].includes(typeof value)) {
        out[key] = value;
      } else if (Array.isArray(value)) {
        out[key] = value.map(v => this._simple(v)).join('|');
      } else {
        out[key] = this._simple(value);
      }
    }
    return out;
  }

  _simple(value) {
    if (value == null) return '';
    if (['string', 'number', 'boolean'].includes(typeof value)) return value;
    return value.id || value.name || JSON.stringify(value);
  }

  _csv(value) {
    const text = value == null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  _download(filename, content, mime) {
    if (typeof document === 'undefined') return;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
}
