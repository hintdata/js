/**
 * @hintdata/js: подсказки hintdata.ru.
 *  • HintData: клиент для своего UI;
 *  • attachHints(input, options): готовый виджет.
 * Подключение: npm (`npm i @hintdata/js`) или `<script src="https://api.hintdata.ru/widget.js">` (поля находит по data-*).
 */
export { HintData, HintDataError } from './core/client.js';
export { ADDRESS_FIELD, nextBound, formatSub, boostFromLocation } from './core/address.js';
export type {
  Service,
  Suggestion,
  SuggestOptions,
  LocationConstraint,
  AddressBound,
  FioPart,
  HintDataConfig,
} from './core/types.js';

export { attachHints, type HintsInstance } from './widget/create.js';
export type { WidgetOptions, WidgetCallbacks } from './widget/options.js';
