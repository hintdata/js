/** Типы hintdata.ru, общие для клиента и виджета. */

/** Сервисы подсказок. Для телефона подсказок нет. */
export type Service =
  | 'address'
  /** Кадастр: в открытом виджете ограничьте ключ списком сайтов или IP. */
  | 'cadastre'
  | 'fio'
  /** Организации и ИП: поиск по названию, ИНН или ОГРН. В ответе есть inn, ogrn, kpp и вложенный name. */
  | 'party'
  | 'bank'
  | 'email'
  | 'country'
  | 'currency'
  | 'okved'
  | 'okpd2'
  | 'oktmo'
  | 'metro'
  | 'fms_unit'
  | 'fns_unit'
  | 'car_brand'
  | 'car_model'
  | 'mktu'
  | 'medical_position'
  | 'court'
  | 'customs'
  | 'okpdtr_profession'
  | 'okpdtr_position'
  | 'postal_office';

/** Компонент адреса (region/city/street/…): имя + тип + коды. */
export interface AddressComponent {
  name?: string;
  type?: string;
  fias_id?: string;
  kladr_id?: string;
}

/** Подсказка. У address заполнены address, components, codes, geo, fias_id; у остальных сервисов поля на верхнем уровне. */
export interface Suggestion {
  value: string;
  full?: string;
  level?: string;
  /** Уверенность 0–1 (только address): низкая — адрес сомнителен. */
  confidence?: number;
  /** Плоские имена компонентов: { region, area, city, settlement, street, house, flat, … }. */
  address?: Record<string, string>;
  /** Детальные компоненты: { region: {name,type,fias_id,kladr_id}, … }. */
  components?: Record<string, AddressComponent>;
  /** Коды: { postal, kladr, region_kladr, okato, oktmo }. */
  codes?: Record<string, string>;
  /** Кадастровый номер объекта (на верхнем уровне, не в codes). Доступен не на всех тарифах. */
  cadastral_num?: string;
  geo?: { lat?: number; lon?: number; precision?: string };
  fias_id?: string;
  fias_level?: number;
  /** Поля сервисов кроме address. */
  [key: string]: unknown;
}

/**
 * Ограничение или предпочтение по территории.
 * У address: названия (`city`, `region`) или коды (`city_fias_id`, `region_kladr_id`).
 * В locations_boost адреса — только коды: `kladr_id`, `fias_id` и `*_kladr_id`, `*_fias_id`.
 * У party API принимает только `{ region: '77' }` (двузначный код региона) или `{ kladr_id: '…' }`
 * (значим только код региона, первые две цифры); остальные ключи API игнорирует.
 * Условия, которые API не поймёт, клиент отправляет как есть и предупреждает в консоли.
 */
export type LocationConstraint = Record<string, string>;

/** Уровень детализации адреса для срезов from_bound/to_bound. */
export type AddressBound = 'region' | 'area' | 'city' | 'settlement' | 'street' | 'house' | 'flat';

/** Часть ФИО: подсказки для отдельного поля «Фамилия», «Имя» или «Отчество». */
export type FioPart = 'SURNAME' | 'NAME' | 'PATRONYMIC';

/** Опции запроса подсказок. */
export interface SuggestOptions {
  /** Сколько подсказок вернуть: 1–20, у кадастра 1–100. В findById у party до 300, у кадастра до 100. */
  count?: number;
  /** Жёсткий фильтр по территории (address и party; формат ограничения у party — см. LocationConstraint). */
  locations?: LocationConstraint[];
  /** Мягкое предпочтение территории: поднимает выше, не отсекает (address и party; формат у party — см. LocationConstraint). */
  locationsBoost?: LocationConstraint[];
  /** Нижняя граница среза по уровню (только address). */
  fromBound?: AddressBound;
  /** Верхняя граница среза по уровню (только address). */
  toBound?: AddressBound;
  /** Только эти части ФИО (только fio): поле «Имя» подсказывает имена, а не полные ФИО. */
  parts?: FioPart[];
  /** Отмена запроса, например при быстром наборе. */
  signal?: AbortSignal;
}

/** Настройки клиента. */
export interface HintDataConfig {
  /** База API (по умолчанию https://api.hintdata.ru). */
  url?: string;
  /** Таймаут запроса, мс (по умолчанию 3000). */
  timeout?: number;
  /** Отключить кэш ответов (по умолчанию кэш включён). */
  noCache?: boolean;
}
