/**
 * text — turns internal values into what the player reads.
 *
 * Actions carry machine labels (`WalkTo(8,13)`, `Sleep(bed)`, `Social(A->B)`):
 * logs, experiments and tests rely on them, so they stay as they are and are
 * translated here, at the last step before the screen. Same for clock hours and
 * money. Anything shown to the player that comes from a label, an hour or an
 * amount goes through this file.
 */
import { ObjectRegistry } from '../systems/ObjectRegistry.js';

/** An object's display name without catalogue remarks: "Couch (social)" → "couch". */
export function objectName(id) {
  const label = ObjectRegistry.get?.(id)?.label ?? String(id ?? '').replace(/^custom_object_?\d*$/, 'handmade object');
  const name = String(label).replace(/\s*\([^)]*\)\s*$/, '').replace(/_/g, ' ').trim();
  return name === name.toUpperCase() ? name : name.toLowerCase();
}

const FIXED = {
  Idle: 'Taking a break', CookMeal: 'Cooking', Depart: 'Leaving home',
  WalkTo: 'Walking', WalkToDoor: 'Walking to the door', RingDoorbell: 'Ringing the doorbell',
  WaitForInvite: 'Waiting to be let in', EnterHouse: 'Coming in', LeaveHouse: 'Leaving',
  VisitSocialize: 'Visiting', ReturnHome: 'Going home',
};
const TASKS = { repair: 'Repairing something', care: 'Looking after someone', meal: 'Cooking for the family',
  dishes: 'Washing the dishes', wash_dishes: 'Washing the dishes', tidy: 'Tidying the kitchen', tidy_kitchen: 'Tidying the kitchen' };

const words = (s) => {
  const t = String(s).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/**
 * @param {string|null|undefined} label internal action label
 * @returns {string} text for the player; '' for no action
 */
export function actionText(label) {
  if (!label) return '';
  const m = /^(.*?)\((.*)\)$/.exec(String(label));
  const head = (m ? m[1] : String(label)).trim(), arg = m?.[2] ?? '';
  if (FIXED[head]) return FIXED[head];
  if (head === 'UseObject') return `Using the ${objectName(arg)}`;
  if (head === 'WaitForResource') return `Waiting for the ${objectName(arg.split(':').pop())}`;
  if (head === 'HouseholdTask') return TASKS[arg] ?? `Housework: ${words(arg).toLowerCase()}`;
  if (head === 'Social') return `Talking with ${arg.split('->').pop() || 'someone'}`;
  if (!m) return /[a-z][A-Z]|_/.test(head) ? words(head) : head;
  // "Sleep(bed)" says it already; "Relax(couch)" gains from naming the object.
  const what = objectName(arg);
  return head.toLowerCase().includes(what) ? head : `${head} · ${what}`;
}

/** Fractional game hour → "14:31". */
export function clockText(hour) {
  const total = Math.floor((((Number(hour) || 0) % 24) + 24) % 24 * 60 + 1e-6);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** The game's currency, everywhere. */
export function money(v) { return `◉${Math.round(Number(v) || 0).toLocaleString('en-US')}`; }

/** Signed whole number: "+3", "−2". */
export function signed(v) {
  const n = Math.round(Number(v) || 0);
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
}

/**
 * Last pass over free text assembled elsewhere (memories, stories): long
 * decimals are rounded, internal notations spelled out. Leaves clean text alone.
 */
export function tidy(text) {
  return String(text ?? '')
    .replace(/\s*\(mood\s*Δ\s*(-?[\d.]+)\)/g, (_, v) => (Math.round(v) ? ` (mood ${signed(v)})` : ''))
    .replace(/\b([a-z]+)\((-?\d+),\s*(-?\d+)\)/gi, (_, w) => actionText(`${w}(0,0)`))
    .replace(/-?\d+\.\d{3,}/g, v => String(Math.round(v * 10) / 10))
    .replace(/\b[a-z]+(?:_[a-z]+)+\b/g, w => w.replace(/_/g, ' '));
}
