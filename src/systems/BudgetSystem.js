/**
 * BudgetSystem — Sprint 5
 * Manages the household budget in coins (◉).
 * - Each household starts with ◉20,000.
 * - Furniture purchases deduct cost.
 * - Career salary payments (from CareerSystem) add income.
 * - Emits: budget:changed { prev, next, delta, reason }
 * - Emits: budget:insufficient { needed, available, item }
 * Serialisable.
 */
import { bus } from '../core/EventBus.js';
import { GameContext } from '../core/GameContext.js';

const STARTING_FUNDS = 20_000;
const MAX_LEDGER_ROWS = 500;

export class BudgetSystem {
  constructor() {
    this._funds = STARTING_FUNDS;
    this._ledger = [];
    this._sequence = 0;
    // Listen for career salary events. MUST be persistent: this singleton is
    // created once at import, but headless runs call bus.clear() between runs
    // (HeadlessRuntime.dispose) — a plain bus.on() listener would be wiped after
    // run 1, leaving every later run with no income → bankruptcy → starvation
    // loop. onPersistent survives clear(), like SkillSystem/MemorySystem.
    bus.onPersistent('career:salary', ({ amount }) => this.credit(amount, 'salary'));
  }

  get funds() { return this._funds; }
  get ledger() {
    return this._ledger.map(row => ({
      ...row,
      item: row.item && typeof row.item === 'object' ? { ...row.item } : row.item ?? null,
    }));
  }

  /** Reset to the starting balance (used to isolate headless runs). */
  reset() {
    this._funds = STARTING_FUNDS;
    this._ledger = [];
    this._sequence = 0;
  }

  /** Set the balance directly (used by the household creator's starting budget). */
  setFunds(amount) {
    const n = Math.max(0, Math.min(9_999_999, Math.floor(Number(amount) || 0)));
    const prev = this._funds;
    this._funds = n;
    this._record(n - prev, 'set', null, prev, n);
  }

  /**
   * Attempt to debit ◉ for a purchase.
   * @returns {boolean} true if successful
   */
  debit(amount, reason = 'purchase', item = null) {
    if (amount > this._funds) {
      bus.emit('budget:insufficient', { needed: amount, available: this._funds, item });
      return false;
    }
    const prev = this._funds;
    this._funds -= amount;
    this._record(-amount, reason, item, prev, this._funds);
    return true;
  }

  /** Add funds (salary, cheat, sell) */
  credit(amount, reason = 'income') {
    const prev = this._funds;
    this._funds = Math.min(9_999_999, this._funds + amount);
    this._record(this._funds - prev, reason, null, prev, this._funds);
  }

  /** Refund a partial amount (sell at 50%) */
  sellRefund(originalCost) {
    this.credit(Math.floor(originalCost * 0.5), 'sell');
  }

  /**
   * Actual cash-flow over a recent day window. `set` is an initial adjustment,
   * not recurring income; refunds remain visible but are not salary forecast.
   */
  summary(days = 7, currentDay = GameContext.day) {
    const startDay = Math.max(0, currentDay - Math.max(1, days) + 1);
    const rows = this._ledger.filter(row => row.day >= startDay && row.reason !== 'set');
    const incomeRows = rows.filter(row => row.delta > 0);
    const expenseRows = rows.filter(row => row.delta < 0);
    const income = incomeRows.reduce((sum, row) => sum + row.delta, 0);
    const expenses = expenseRows.reduce((sum, row) => sum + Math.abs(row.delta), 0);
    const observedDays = new Set(rows.map(row => row.day)).size;
    // Days without a transaction are still real observations. Dividing only by
    // transaction days made sporadic salaries and one-off purchases look daily.
    const divisor = Math.max(1, Math.min(days, currentDay - startDay + 1));
    const byReason = {};
    for (const row of rows) byReason[row.reason] = (byReason[row.reason] ?? 0) + row.delta;
    const expenseProfiles = {};
    for (const row of expenseRows) {
      const amount = Math.abs(row.delta);
      const profile = expenseProfiles[row.reason] ?? {
        count: 0,
        total: 0,
        average: 0,
        min: Infinity,
        max: 0,
        last: 0,
      };
      profile.count += 1;
      profile.total += amount;
      profile.average = profile.total / profile.count;
      profile.min = Math.min(profile.min, amount);
      profile.max = Math.max(profile.max, amount);
      profile.last = amount;
      expenseProfiles[row.reason] = profile;
    }
    return {
      days,
      startDay,
      endDay: currentDay,
      observedDays,
      income,
      expenses,
      net: income - expenses,
      avgDailyIncome: income / divisor,
      avgDailyExpense: expenses / divisor,
      byReason,
      expenseProfiles,
      transactionCount: rows.length,
    };
  }

  forecast(days = 7, currentDay = GameContext.day) {
    const history = this.summary(7, currentDay);
    return {
      horizonDays: days,
      basedOnTransactions: history.transactionCount,
      confidence: Math.min(1, history.observedDays / 7),
      projectedIncome: Math.round(history.avgDailyIncome * days),
      projectedExpenses: Math.round(history.avgDailyExpense * days),
      projectedNet: Math.round((history.avgDailyIncome - history.avgDailyExpense) * days),
    };
  }

  _record(delta, reason, item, prev, next) {
    const game = GameContext.game;
    const row = {
      id: ++this._sequence,
      day: game?.clock?.day ?? 0,
      hour: game?.clock?.hour ?? 0,
      tick: game?.tick ?? 0,
      delta,
      prev,
      balance: next,
      reason,
      item: item && typeof item === 'object' ? { ...item } : item ?? null,
    };
    this._ledger.push(row);
    if (this._ledger.length > MAX_LEDGER_ROWS) this._ledger.splice(0, this._ledger.length - MAX_LEDGER_ROWS);
    bus.emit('budget:changed', { prev, next, delta, reason, item, transaction: { ...row } });
    bus.emit('budget:transaction', { ...row });
  }

  serialise() {
    return {
      funds: this._funds,
      ledger: this._ledger,
      sequence: this._sequence,
    };
  }

  restore(data) {
    if (data?.funds != null) this._funds = data.funds;
    this._ledger = Array.isArray(data?.ledger)
      ? data.ledger.slice(-MAX_LEDGER_ROWS).map(row => ({ ...row }))
      : [];
    this._sequence = data?.sequence ?? this._ledger.reduce((max, row) => Math.max(max, row.id ?? 0), 0);
  }
}

export const budgetSystem = new BudgetSystem();
