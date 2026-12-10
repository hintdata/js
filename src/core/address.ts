/** Хелперы по адресу без DOM и сети. */
import type { AddressBound, LocationConstraint, Suggestion } from './types.js';

/** Алиас поля подсказки → значение из suggestion. */
export const ADDRESS_FIELD: Record<string, (s: Suggestion) => string> = {
  postal: (s) => s.codes?.postal ?? '',
  region: (s) => s.address?.region ?? '',
  area: (s) => s.address?.area ?? '',
  city: (s) => s.address?.city ?? '',
  settlement: (s) => s.address?.settlement ?? '',
  street: (s) => s.address?.street ?? '',
  house: (s) => s.address?.house ?? '',
  kladr: (s) => s.codes?.kladr ?? '',
  fias: (s) => s.fias_id ?? '',
  cadastral: (s) => s.cadastral_num ?? '',
  geo: (s) => (s.geo?.lat != null && s.geo?.lon != null ? `${s.geo.lat}, ${s.geo.lon}` : ''),
};

/** Компонент адреса → уровень его вложенных объектов. territory (парк, СНТ, ГСК, квартал) стоит между населённым пунктом и улицей. */
const LADDER: Array<{ component: string; bound: AddressBound }> = [
  { component: 'house', bound: 'flat' },
  { component: 'street', bound: 'house' },
  { component: 'territory', bound: 'house' },
  { component: 'settlement', bound: 'house' },
  { component: 'city', bound: 'street' },
  { component: 'area', bound: 'city' },
  { component: 'region', bound: 'city' },
];

const LEVELS: readonly AddressBound[] = ['region', 'area', 'city', 'settlement', 'street', 'house', 'flat'];

/** Уровень не глубже `to`. */
export function notDeeper(level: AddressBound, to: string | null): AddressBound {
  const max = LEVELS.indexOf(to as AddressBound);
  return max >= 0 && LEVELS.indexOf(level) > max ? LEVELS[max] : level;
}

/** Квартира или комната: глубже уровней нет. */
function atBottom(s: Suggestion): boolean {
  const a = s.address ?? {};
  return Boolean(a.flat || a.room);
}

/** Следующий уровень детализации по самому глубокому заполненному компоненту `address`. null: глубже некуда. */
export function nextBound(s: Suggestion): AddressBound | null {
  if (atBottom(s)) return null;
  const a = s.address ?? {};
  return LADDER.find((l) => a[l.component])?.bound ?? null;
}

/** Шаг drill-down по выбранному объекту: поле `*_fias_id` самого глубокого компонента с fias и следующий уровень. null: глубже некуда или нет fias. */
export function drillStep(s: Suggestion): { field: string; fias: string; bound: AddressBound } | null {
  if (atBottom(s)) return null;
  const a = s.address ?? {};
  const c = s.components ?? {};
  // Берётся ближайший уровень, у которого есть fias.
  for (const l of LADDER) {
    const fias = a[l.component] ? c[l.component]?.fias_id || '' : '';
    if (fias) return { field: `${l.component}_fias_id`, fias, bound: l.bound };
  }
  return null;
}

/**
 * Вторая строка подсказки из набора полей, `value` пропускается.
 * У адреса сначала применяется ADDRESS_FIELD, имена вне карты разбираются как у других сервисов (например, `codes.oktmo`).
 */
export function formatSub(s: Suggestion, fields: string[], isAddress: boolean): string {
  const out: string[] = [];
  for (const f of fields) {
    if (f === 'value') continue;
    const mapped = isAddress ? ADDRESS_FIELD[f]?.(s) : undefined;
    const v = mapped ?? scalar(pick(s, f));
    if (v) out.push(v);
  }
  return out.join(', ');
}

/**
 * Значение подсказки по алиасу, в том числе вложенное (`management.name`, `okveds.0.code`).
 * Порядок: точное поле верхнего уровня, затем путь через точку, затем подчёркивания как путь
 * (в `data-fill-*` точку не записать: `data-fill-management-name` → `management.name`).
 */
function pick(s: Suggestion, alias: string): unknown {
  if (alias in s) return unwrap(s[alias]);
  if (alias.includes('.')) {
    let cur: unknown = s;
    for (const step of alias.split('.')) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = (cur as Record<string, unknown>)[step];
    }
    return unwrap(cur);
  }
  return unwrap(descend(s, alias.split('_')));
}

/** Разбор подчёркиваний как пути: на каждом уровне берётся самый длинный подходящий ключ, затем более короткие. */
function descend(obj: unknown, tokens: string[]): unknown {
  if (obj === null || typeof obj !== 'object') return undefined;
  const rec = obj as Record<string, unknown>;
  for (let take = tokens.length; take >= 1; take--) {
    const key = tokens.slice(0, take).join('_');
    if (!(key in rec)) continue;
    if (take === tokens.length) return rec[key];
    const deeper = descend(rec[key], tokens.slice(take));
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}

/** Объект с текстовым `value` заменяется этим `value`. */
function unwrap(raw: unknown): unknown {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    const inner = (raw as Record<string, unknown>).value;
    if (typeof inner === 'string' || typeof inner === 'number') return inner;
  }
  return raw;
}

/** Только скаляр, объекты и массивы дают пустую строку. */
function scalar(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return '';
}

/** Гео-буст из ответа iplocate: KLADR города, иначе региона. */
export function boostFromLocation(loc: Suggestion | null): LocationConstraint | null {
  if (!loc) return null;
  const kladr = loc.components?.city?.kladr_id || loc.codes?.region_kladr || loc.components?.region?.kladr_id;
  return kladr ? { kladr_id: kladr } : null;
}
