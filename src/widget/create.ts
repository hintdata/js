/**
 * attachHints — навесить готовый виджет подсказок на поле программно.
 *   import { attachHints } from '@hintdata/js';
 *   const h = attachHints(input, { service: 'address', key: 'pk_…', onSelect: (x) => … });
 *   h.destroy();   // снять
 */
import { HintData } from '../core/client.js';
import { Widget } from './widget.js';
import type { WidgetOptions } from './options.js';

/** Управление живым виджетом. */
export interface HintsInstance {
  /** Заменить часть опций, не теряя фокус (связанные поля). key, url и client не меняются. */
  setOptions(patch: Partial<WidgetOptions>): void;
  /** Очистить поле, список и выбор (дочерним полям уходит `hintdata:unselect`). input и change не рассылаются. */
  clear(): void;
  /** Приостановить подсказки. Поле на это время получает назад свои autocomplete, role и aria-атрибуты. */
  disable(): void;
  /** Вернуть подсказки после disable(). */
  enable(): void;
  /** Снять обработчики, убрать выпадашку, вернуть атрибуты поля. */
  destroy(): void;
}

/** Виджет на поле: повторный attachHints заменяет предыдущий. */
const ATTACHED = new WeakMap<Element, HintsInstance>();

export function attachHints(
  input: HTMLInputElement | HTMLTextAreaElement,
  options: WidgetOptions = {},
): HintsInstance {
  // Повторный вызов на том же поле заменяет виджет.
  ATTACHED.get(input)?.destroy();

  // Без `options.client` у поля свой клиент и свой кэш.
  const hd = options.client ?? new HintData(options.key ?? '', { url: options.url });
  const widget = new Widget(input, hd, options);
  const instance: HintsInstance = {
    setOptions: (patch) => widget.setOptions(patch),
    clear: () => widget.clear(),
    disable: () => widget.disable(),
    enable: () => widget.enable(),
    destroy: () => {
      // старый хэндл не снимает с учёта новый виджет
      if (ATTACHED.get(input) === instance) ATTACHED.delete(input);
      widget.destroy();
    },
  };
  ATTACHED.set(input, instance);
  return instance;
}
