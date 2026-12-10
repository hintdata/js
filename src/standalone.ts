/**
 * Standalone-сборка widget.js (IIFE для тега <script>): вешает виджет на поля с [data-hintdata], в том числе добавленные позже.
 * <script src="…/widget.js" data-key="pk_…"></script> + <input data-hintdata="address">
 */
import { HintData } from './core/client.js';
import { attachHints as rawAttachHints, type HintsInstance } from './widget/create.js';
import { parseDataAttrs, type WidgetOptions } from './widget/options.js';

type Field = HTMLInputElement | HTMLTextAreaElement;
const SELECTOR = '[data-hintdata]';

const DEFAULT_BASE = 'https://api.hintdata.ru';

/** Ключ и url подключившего <script> (data-* или ?key=, ?url= в src). Читается при загрузке: document.currentScript доступен только в синхронном коде. */
function scriptConfig(): { key: string; url: string; file: string } {
  const tag = document.currentScript;
  // <img name="currentScript"> в разметке подменяет это свойство
  const cur = tag instanceof HTMLScriptElement ? tag : null;
  let key = cur?.getAttribute('data-key') ?? '';
  let url = cur?.getAttribute('data-url') ?? '';
  if (cur?.src) {
    try {
      const q = new URL(cur.src).searchParams;
      key = key || q.get('key') || '';
      url = url || q.get('url') || '';
    } catch {
      /* ignore */
    }
  }
  return { key, url: url || DEFAULT_BASE, file: cur?.src.split(/[?#]/)[0] ?? '' };
}

interface HdDemoEl {
  __hdDemo?: WidgetOptions['demoItems'];
}

const SCRIPT = scriptConfig();
// виджеты по полю, чтобы снять их, когда поле уходит из DOM
const INSTANCES = new WeakMap<Element, HintsInstance>();
/** Поля, которые автоскан уже видел. */
const SCANNED = new WeakSet<Element>();
/** Веб-компоненты, которые ждут регистрации. */
const WAITING = new WeakSet<Element>();

/** Ключ и url со скрипта для автоскана и window.hintData.attachHints. window.HINTDATA_KEY читается в момент подключения виджета. */
function withScriptDefaults(opts: WidgetOptions): WidgetOptions {
  const g = (window as unknown as { HINTDATA_KEY?: string }).HINTDATA_KEY;
  opts.key = opts.key || SCRIPT.key || g || '';
  opts.url = opts.url || SCRIPT.url;
  return opts;
}

function markupOptions(el: Field): WidgetOptions {
  const opts = parseDataAttrs(el);
  // образцы для режима demo передаются свойством поля __hdDemo
  const demo = (el as unknown as HdDemoEl).__hdDemo;
  if (Array.isArray(demo)) opts.demoItems = demo;
  return opts;
}

/** window.hintData.attachHints: как импортируемый attachHints, но с ключом и url со скрипта. У размеченного поля options дополняют его data-*. */
function attachHints(input: Field, options: WidgetOptions = {}): HintsInstance {
  if (!input.matches(SELECTOR)) return rawAttachHints(input, withScriptDefaults({ ...options }));

  const opts: WidgetOptions = markupOptions(input);
  for (const [name, value] of Object.entries(options)) {
    // { key: undefined } не стирает data-key
    if (undefined !== value) Object.assign(opts, { [name]: value as unknown });
  }
  const hints = rawAttachHints(input, withScriptDefaults(opts));
  const instance: HintsInstance = {
    ...hints,
    destroy: () => {
      hints.destroy();
      // такое поле автоскан подключит сам
      const unseen = !input.isConnected || !SCANNED.has(input);
      if (unseen && INSTANCES.get(input) === instance) INSTANCES.delete(input);
    },
  };
  // учёт размеченного поля, чтобы автоскан не заменил виджет
  INSTANCES.set(input, instance);
  return instance;
}

/** input, textarea или веб-компонент с value. */
function isField(el: Element): el is Field {
  const tag = el.localName;
  return 'input' === tag || 'textarea' === tag || (tag.includes('-') && 'value' in el);
}

/** У веб-компонента value появляется после регистрации. */
function awaitUpgrade(el: Element): void {
  const tag = el.localName;
  if (!tag.includes('-') || WAITING.has(el) || customElements.get(tag)) return;
  WAITING.add(el);
  customElements.whenDefined(tag).then(
    () => {
      if (el.isConnected) attach(el);
    },
    () => undefined, // имя не годится для веб-компонента
  );
}

function attach(el: Element): void {
  if (!isField(el)) {
    awaitUpgrade(el);
    return;
  }
  SCANNED.add(el);
  if (INSTANCES.has(el)) return;
  INSTANCES.set(el, rawAttachHints(el, withScriptDefaults(markupOptions(el))));
}

function attachAll(root: ParentNode = document): void {
  root.querySelectorAll(SELECTOR).forEach(attach);
}

/** Поле изъято из DOM: снять виджет вместе с выпадашкой. */
function detach(el: Element): void {
  if (el.isConnected) return; // перемещение, не удаление
  SCANNED.delete(el);
  INSTANCES.get(el)?.destroy();
  INSTANCES.delete(el);
}

function boot(): void {
  attachAll();
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      r.removedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        const el = n as Element;
        if (el.matches(SELECTOR)) detach(el);
        el.querySelectorAll?.(SELECTOR).forEach(detach);
      });
    }
    attachAll();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
}

/** Первая ли это копия скрипта с такими файлом, url и ключом. Отметка хранится на <html>. */
function firstCopy(): boolean {
  const root = document.documentElement as HTMLElement & { __hdLoaded?: string[] };
  const id = [SCRIPT.file, SCRIPT.url, SCRIPT.key].join(' ');
  const loaded = root.__hdLoaded ?? [];
  if (loaded.includes(id)) return false;
  root.__hdLoaded = [...loaded, id];
  return true;
}

if (firstCopy()) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // ручная инициализация: window.hintData.scan(root), .attachHints(input, options); HintData для общего клиента на форму
  (window as unknown as { hintData?: unknown }).hintData = {
    scan: attachAll,
    attachHints,
    HintData,
  };
}
