/** Проверка `locations` и `locations_boost`: запрос не меняется, непонятные условия дают предупреждение в консоли. */
import type { Service } from './types.js';
import { warnOnce } from './warn.js';

/** Сервисы с территорией: остальным `locations` и `locations_boost` не отправляются. */
export const GEO_SERVICES: ReadonlySet<Service> = new Set<Service>(['address', 'party']);

/** API адресов читает только первые 20 условий. */
const ADDRESS_MAX = 20;
const NAME_KEY =
  /^(?:(?:region|area|city|settlement|street)(?:_type_full)?|postal_code|okato|oktmo|country|country_iso_code|region_iso_code)$/;
const CODE_KEY = /(?:^|_)(?:fias|kladr)_id$/;

/** Поймёт ли API условие целиком. */
function understood(service: Service, boost: boolean, item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const filled = Object.entries(item).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  return (
    filled.length > 0 &&
    filled.every(([key, v]: [string, unknown]) => {
      if (typeof v !== 'string' && typeof v !== 'number') return false;
      if (service === 'address') return CODE_KEY.test(key) || (!boost && NAME_KEY.test(key));
      if (key === 'region') return /^\d{2}$/.test(String(v));
      return key === 'kladr_id' && /^\d{2}/.test(String(v));
    })
  );
}

export function checkLocations(
  service: Service,
  name: 'locations' | 'locations_boost',
  value: unknown,
): void {
  if (!value || (Array.isArray(value) && !value.length)) return;
  if (!GEO_SERVICES.has(service)) {
    warnOnce(`${name} у ${service} не отправляется: территорию понимают только address и party.`);
    return;
  }
  const boost = name === 'locations_boost';
  if (!Array.isArray(value) || !value.every((item) => understood(service, boost, item))) {
    const expected =
      service === 'party'
        ? "код региона: { region: '77' } или { kladr_id: '7700000000000' }"
        : boost
          ? "коды: { kladr_id: '…' }, { city_fias_id: '…' }"
          : "названия или коды: { city: 'Тверь' }, { city_fias_id: '…' }";
    warnOnce(`${name} у ${service} сработает не так, как задано. Нужен массив условий, в них ${expected}.`);
  } else if (service === 'address' && !boost && value.length > ADDRESS_MAX) {
    warnOnce(`${name} у ${service}: учитываются первые ${ADDRESS_MAX} условий.`);
  }
}
