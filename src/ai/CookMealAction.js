import { Action, WalkToAction, findReachableInteractionCell } from './Action.js';
import { bus }          from '../core/EventBus.js';
import { budgetSystem } from '../systems/BudgetSystem.js';
import { skillSystem }  from '../systems/SkillSystem.js';
import { pickRecipe }   from '../config/recipes.js';
import { GameContext }  from '../core/GameContext.js';
import cfg              from '../config/gameConfig.js';

const MEAL_COST = 15; // ◉ per meal — parity with the old fridge eat
// Hunger restored by meal quality tier.
const QUALITY_HUNGER = { poor: 30, normal: 45, good: 55, excellent: 65 };
// A completed meal never leaves the cook below this hunger — even a low-skill
// "poor" meal (+30) fully feeds, so a Sim that successfully cooks can't keep
// spiralling to starvation (2026-06-24 log: cooked repeatedly yet stayed at 0).
const SATIETY_FLOOR = 75;
// Nutrition score per quality tier (0..1) — feeds energy and long-term health (M12).
export const QUALITY_SCORE = { poor: 0.25, normal: 0.55, good: 0.8, excellent: 1.0 };

/**
 * Food-poisoning chance for a meal (M12): worse quality → higher risk, but a
 * skilled cook handles food safely. Returns a probability 0..1.
 */
export function poisoningChance(tier, cookSkill = 0) {
  const base = cfg.health?.poisoningChance?.[tier] ?? 0;
  return Math.max(0, base * (1 - Math.min(10, cookSkill) / 10));
}

/** Rolling nutrition average (0..1) for a Sim from a freshly eaten meal. */
export function updateNutrition(sim, qualityScore) {
  const prev = sim._nutrition ?? 0.6;
  sim._nutrition = +(prev * 0.7 + qualityScore * 0.3).toFixed(3);
  return sim._nutrition;
}

/**
 * CookMealAction — WP3 food lifecycle (Milestone 7).
 *
 * Replaces the fridge's direct hunger fix with a real pipeline run as ONE
 * composite action with an internal phase machine:
 *
 *   fridge (ingredients) → counter (prep) → stove/oven (cook) → table → eat
 *
 * The fridge leg is mandatory and must be reached. Prep/cook/table stations are
 * optional, but only contribute to quality and comfort when the Sim actually
 * reaches them. This preserves the bare-lot fallback without allowing meals to
 * complete through walls. A served meal feeds nearby hungry household members.
 */
export class CookMealAction extends Action {
  constructor(sim, world, fridge = null) {
    super('CookMeal');
    this._sim = sim;
    this._world = world;
    this._fridge = fridge ?? world.furniture.find(f => f.id === 'fridge');
  }

  enter() {
    if (!this._fridge || this._fridge.broken ||
        !findReachableInteractionCell(this._sim, this._world, this._fridge.gx, this._fridge.gz)) {
      const reason = !this._fridge
        ? 'no_food_source'
        : this._fridge.broken
          ? 'food_source_broken'
          : 'fridge_unreachable';
      bus.emit('food:eatAborted', {
        simId: this._sim.id, simName: this._sim.name,
        reason,
        hunger: this._sim.needs?.get?.('hunger') ?? -1,
        budget: budgetSystem.funds,
      });
      this.fail(reason);
      return;
    }
    if (!this._world.reserveFurniture(this._fridge, this._sim)) {
      this.fail('fridge_busy');
      return;
    }
    if (!budgetSystem.debit(MEAL_COST, 'meal', { simId: this._sim.id, simName: this._sim.name })) {
      bus.emit('food:eatAborted', {
        simId: this._sim.id, simName: this._sim.name,
        reason: 'budget_insufficient',
        hunger: this._sim.needs?.get?.('hunger') ?? -1,
        budget: budgetSystem.funds,
      });
      this.fail('budget_insufficient');
      return;
    }

    this._needsBefore = this._sim.needs.getAll?.() ?? {};
    const f = this._world.furniture;
    this._prep      = f.find(o => !o.broken && o.functionTags?.includes('prep'));
    this._appliance = f.find(o => !o.broken && o.functionTags?.includes('cook') && o.id !== 'fridge');
    this._table     = f.find(o => !o.broken && o.functionTags?.includes('eat') && o.id !== 'fridge');
    this._cookSkill = skillSystem.getLevel?.(this._sim, 'cooking') ?? 0;
    this._recipe    = pickRecipe(this._cookSkill);

    // Build the leg sequence from whatever stations exist. The final 'eat' leg
    // happens at the table when present, otherwise wherever the Sim ended up.
    this._steps = [];
    if (this._fridge)    this._steps.push({ f: this._fridge,    dwell: 2, role: 'fridge', required: true });
    if (this._prep)      this._steps.push({ f: this._prep,      dwell: 3, role: 'prep' });
    if (this._appliance) this._steps.push({ f: this._appliance, dwell: 4, role: 'appliance' });
    if (this._table)     this._steps.push({ f: this._table,     dwell: 0, role: 'table' });
    this._steps.push({ f: null, dwell: 5, eat: true });

    this._used = {};
    this._i = -1;
    this._advance();
  }

  _advance() {
    this._releaseStation();
    this._i++;
    if (this._i >= this._steps.length) { this._finish(); return; }
    const step = this._steps[this._i];
    this._currentStep = step;
    this._dwell = step.dwell;
    if (step.f) {
      if (step.f !== this._fridge && !this._world.reserveFurniture(step.f, this._sim)) {
        this._advance();
        return;
      }
      this._station = step.f;
      const spot = findReachableInteractionCell(
        this._sim, this._world, step.f.gx, step.f.gz);
      if (!spot) {
        if (step.required) {
          this.fail(`${step.role}_unreachable`);
          return;
        }
        this._advance();
        return;
      }
      this._sub = new WalkToAction(
        this._sim, this._world, spot.x, spot.z, { exact: true });
      this._sub.enter();
    } else {
      this._sub = null;
    }
  }

  update(dt) {
    if (this.done) return;
    if (this._sub) {
      if (!this._sub.done) {
        this._sub.update(dt);
        if (!this._sub.done) return;
      }
      if (this._sub.failed) {
        if (this._currentStep?.required) {
          this.fail(this._sub.outcome?.reason ?? `${this._currentStep.role}_unreachable`);
          return;
        }
        this._advance();
        return;
      }
      if (this._currentStep?.role) this._used[this._currentStep.role] = true;
      this._sub = null;
      // Cooking walks a chain of stations (fridge → prep → appliance → table);
      // adopt each station's own pose on arrival, so the Sim works at the stove
      // and sits down at the table.
      this._sim.setPose?.(this._station?.pose ?? true, { furniture: this._station });
    }
    this._dwell -= dt;
    if (this._dwell <= 0) this._advance();
  }

  _finish() {
    if (this._steps && !this._used?.fridge) {
      this.fail('fridge_not_reached');
      return;
    }
    let tier = this._cookSkill >= 8 ? 'excellent'
             : this._cookSkill >= 5 ? 'good'
             : this._cookSkill >= 2 ? 'normal' : 'poor';
    if (!this._used?.appliance && !this._used?.prep) tier = 'poor'; // eaten raw
    const gain = QUALITY_HUNGER[tier];
    const score = QUALITY_SCORE[tier];

    const hungerNow = this._sim.needs?.get?.('hunger') ?? 0;
    this._sim.needs?.restore?.('hunger', Math.max(gain, SATIETY_FLOOR - hungerNow));
    this._sim.needs?.restore?.('energy', score * 5); // nutrition → a little energy (M12)
    updateNutrition(this._sim, score);
    if (this._used?.table) {
      this._sim.needs?.restore?.('comfort', 5);
      this._sim.needs?.restore?.('social', 8);
      this._sim.needs?.restore?.('status', 4);
    } else {
      this._sim.needs?.decay?.('comfort', 3); // ate standing
    }
    skillSystem.gain?.(this._sim, 'cooking', 0.2);
    const stationByRole = {
      fridge: this._fridge,
      prep: this._prep,
      appliance: this._appliance,
      table: this._table,
    };
    for (const role of Object.keys(this._used ?? {})) {
      stationByRole[role]?.applyWear?.(undefined, {
        simId: this._sim.id,
        source: `cook_${role}`,
      });
    }

    bus.emit('food:cooked', {
      simId: this._sim.id, simName: this._sim.name,
      recipe: this._recipe.id, quality: tier,
      taskId: this._householdTaskId ?? null,
    });

    // Group meal: feed other present, hungry household members from the servings.
    let served = 1;
    if (this._used?.table && this._recipe.servings > 1) {
      const sims = GameContext.sims();
      const others = sims.filter(s =>
        s.id !== this._sim.id && !s._isVisitor && !s._atWork && !s._outing &&
        Math.abs(s.gx - this._sim.gx) + Math.abs(s.gz - this._sim.gz) <= 3 &&
        (s.needs?.get?.('hunger') ?? 100) < 60);
      for (const o of others) {
        if (served >= this._recipe.servings) break;
        const oHunger = o.needs?.get?.('hunger') ?? 0;
        o.needs?.restore?.('hunger', Math.max(gain * 0.8, SATIETY_FLOOR - oHunger));
        o.needs?.restore?.('social', 6);
        updateNutrition(o, score);
        served++;
      }
    }

    bus.emit('food:eaten', {
      simId: this._sim.id, simName: this._sim.name,
      recipe: this._recipe.id, quality: tier, servings: served,
    });

    // Cooking dirties the kitchen (WP3/WP8 dish-washing loop).
    this._world.soilKitchen?.(1);

    // Food poisoning arises from the actual meal (M12): worse quality + lower
    // cooking skill → higher risk, amplified by a dirty kitchen.
    const hygieneMult = 1 + (100 - (this._world.kitchenHygiene ?? 100)) / 100;
    if (Math.random() < poisoningChance(tier, this._cookSkill) * hygieneMult) {
      bus.emit('food:poisoning', { simId: this._sim.id, simName: this._sim.name, quality: tier });
      GameContext.game?.healthSystem?.reportIncident?.(
        this._sim.id, 0.5, 'food_poisoning', { illness: 'food poisoning', cause: 'food_poisoning' });
    }

    bus.emit('story:entry', {
      simId: this._sim.id,
      text: `${this._sim.name} cooked ${this._recipe.label} (${tier})${served > 1 ? ` for ${served}` : ''}.`,
      cat: 'family', category: 'family',
    });
    const needsAfter = this._sim.needs.getAll?.() ?? {};
    this._sim.brain?.expBias?.recordOutcome?.({
      verb: 'cook',
      target: this._fridge,
      utility: { hunger: QUALITY_HUNGER[tier], comfort: this._used?.table ? 5 : 0 },
    }, this._needsBefore ?? {}, needsAfter);
    this.succeed({
      quality: tier,
      servings: served,
      taskId: this._householdTaskId ?? null,
    });
  }

  exit() {
    this._sim.setPose?.(null);
    this._releaseStation();
    this._world?.releaseFurniture?.(this._fridge, this._sim);
  }

  _releaseStation() {
    if (this._station && this._station !== this._fridge) {
      this._world?.releaseFurniture?.(this._station, this._sim);
    }
    this._station = null;
  }
}
