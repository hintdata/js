/** Widget: выпадающий список подсказок на одном <input> или <textarea>. */
import { HintData, HintDataError } from '../core/client.js';
import { drillStep, formatSub, notDeeper } from '../core/address.js';
import { GEO_SERVICES } from '../core/locations.js';
import type { LocationConstraint, Service, Suggestion, SuggestOptions } from '../core/types.js';
import { resolveOptions, type ResolvedOptions, type WidgetOptions } from './options.js';
import { warnOnce } from '../core/warn.js';
import { ICON, ICONS, injectStyles } from './styles.js';

// Сервисы, поддерживаемые виджетом.
const SUPPORTED: Service[] = [
  'address',
  'cadastre',
  'fio',
  'party',
  'bank',
  'email',
  'country',
  'currency',
  'okved',
  'okpd2',
  'oktmo',
  'metro',
  'fms_unit',
  'fns_unit',
  'car_brand',
  'car_model',
  'mktu',
  'medical_position',
  'court',
  'customs',
  'okpdtr_profession',
  'okpdtr_position',
  'postal_office',
];

// Экранирование HTML; null и undefined — пустая строка.
function esc(s: string | null | undefined): string {
  return String(s ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );
}

/** События, которые виджет шлёт сам: по ним не запускается поиск. */
const OWN_EVENTS = new WeakSet<Event>();

/** input и change: на них держатся биндинги (Vue v-model, Angular ngModel). */
function notify(el: HTMLElement): void {
  for (const type of ['input', 'change']) {
    const event = new Event(type, { bubbles: true });
    OWN_EVENTS.add(event);
    el.dispatchEvent(event);
  }
}

/** Запись value в поле. React подменяет value на самом поле, поэтому у input и textarea используется сеттер прототипа. */
function write(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const win = el.ownerDocument.defaultView;
  const field = { input: win?.HTMLInputElement, textarea: win?.HTMLTextAreaElement }[el.localName];
  const native = field && Object.getOwnPropertyDescriptor(field.prototype, 'value');
  if (native?.set && Object.prototype.hasOwnProperty.call(el, 'value')) native.set.call(el, value);
  else el.value = value;
}

function setAttr(el: Element, name: string, value: string | null): void {
  if (null === value) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

/** Опции, от которых зависит ответ API. */
const QUERY_OPTS = ['service', 'count', 'locations', 'from', 'to', 'parts', 'geo'] as const;

/** Смещение от точки касания в пикселях, после которого касание считается жестом, а не тапом. */
const TAP_SLOP = 16;

/** Счётчик виджетов для уникальных id. */
let seq = 0;

const PARTY_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Действует',
  LIQUIDATING: 'В процессе ликвидации',
  LIQUIDATED: 'Деятельность прекращена',
  BANKRUPT: 'Банкротство',
  REORGANIZING: 'В процессе реорганизации',
};

export class Widget {
  private readonly el: HTMLInputElement | HTMLTextAreaElement;
  private readonly hd: HintData;
  private o: ResolvedOptions;
  private readonly doc: Document;

  private panel: HTMLDivElement | null = null;
  private items: Suggestion[] = [];
  private active = -1;
  private boost: LocationConstraint | null = null;
  private located = false;
  /** Идёт рассылка собственных событий поля (см. select). */
  private emitting = false;
  private dead = false;
  private off = false;
  private typing: ReturnType<typeof setTimeout> | undefined;
  private closing: ReturnType<typeof setTimeout> | undefined;
  /** `from` выведен из родителя, а не задан интегратором. */
  private fromDerived = false;
  /** Атрибуты, которые виджет занимает: имя, значение сайта, значение виджета. */
  private readonly attrs: Array<[string, string | null, string | null]>;
  /** Значение, выбранное из подсказок. */
  private picked: string | null = null;
  /** Опции как переданы: setOptions накладывает патч на них. */
  private raw: WidgetOptions;
  /** Идентификаторы для aria-связок. */
  private readonly ids: { panel: string; opt: string };
  /** Отписка от поля-родителя (опция parent). */
  private parentBound: (() => void) | null = null;
  private aborter: AbortController | null = null;
  /** Запрос в полёте: углубление после выбора, а не поиск по тексту поля. */
  private drilling = false;
  private readonly listeners: Array<[string, EventListener]> = [];
  private readonly winListeners: Array<[string, EventListener, AddEventListenerOptions]> = [];

  constructor(el: HTMLInputElement | HTMLTextAreaElement, hd: HintData, options: WidgetOptions) {
    this.el = el;
    this.hd = hd;
    this.raw = options;
    this.o = resolveOptions(options);
    this.doc = el.ownerDocument;

    const n = ++seq;
    this.ids = { panel: `hd-panel-${n}`, opt: `hd-opt-${n}-` };
    const ours: Array<[string, string | null]> = [
      ['autocomplete', 'off'],
      ['role', 'combobox'],
      ['aria-autocomplete', 'list'],
      ['aria-expanded', 'false'],
      ['aria-controls', this.ids.panel],
      ['aria-activedescendant', null],
    ];
    this.attrs = ours.map(([name, value]) => [name, el.getAttribute(name), value]);
    this.takeAttrs();

    // Панель следует за полем при прокрутке (capture: и во вложенных контейнерах) и изменении размера окна, кроме flow.
    const win = this.doc.defaultView ?? window;
    // Не чаще раза за кадр.
    let frame = 0;
    const reposition: EventListener = (e) => {
      if (frame || !this.isOpen() || 'flow' === this.o.placement) return;
      if (e.target instanceof Node && this.panel?.contains(e.target)) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        if (this.isOpen()) this.place();
      });
    };
    this.onWin(win, 'scroll', reposition, { capture: true, passive: true });
    this.onWin(win, 'resize', reposition, { passive: true });

    // demo: без сети и ключа, данные из options.demoItems.
    if (this.o.demo) {
      this.items = this.o.demoEmpty || !this.o.demoItems ? [] : this.o.demoItems;
      queueMicrotask(() => this.render(''));
      return;
    }

    // только пользовательский ввод, не собственные события из select()
    this.on('input', (e) => {
      if (this.emitting) return;
      // Правка после выбора сбрасывает выбор.
      if (this.el.value !== this.picked) this.unselect();
      if (OWN_EVENTS.has(e) || this.el.value.trim().length < this.o.minChars) {
        this.stop();
        return;
      }
      this.schedule();
    });
    this.on('focus', () => {
      clearTimeout(this.closing);
      this.onFocus();
    });
    // клик по сфокусированному полю с текстом снова показывает подсказки
    this.on('click', () => this.reopen());
    this.on('keydown', (e) => this.onKey(e as KeyboardEvent));
    this.on('blur', () => {
      // при возврате фокуса запрос выполняется заново
      if (this.typing || this.aborter) this.stop();
      clearTimeout(this.closing);
      this.closing = setTimeout(() => this.close(), 150);
      this.reportUnconfirmed();
    });

    this.bindParent();

    // Город по IP определяется заранее.
    void this.locate();
  }

  /** Атрибуты combobox и autocomplete="off". Значения, которые сайт сменил сам, не меняются. */
  private takeAttrs(): void {
    for (const [name, site, ours] of this.attrs) {
      if (this.el.getAttribute(name) === site) setAttr(this.el, name, ours);
    }
  }

  /** Вернуть полю атрибуты сайта. Значение, которое сайт поставил поверх нашего (например, autocomplete="new-password"), остаётся. */
  private releaseAttrs(): void {
    for (const [name, site, ours] of this.attrs) {
      if (this.el.getAttribute(name) === ours) setAttr(this.el, name, site);
    }
  }

  private on(type: string, fn: EventListener): void {
    this.el.addEventListener(type, fn);
    this.listeners.push([type, fn]);
  }

  private onWin(win: Window, type: string, fn: EventListener, opts: AddEventListenerOptions): void {
    win.addEventListener(type, fn, opts);
    this.winListeners.push([type, fn, opts]);
  }

  private resolve(t: string | HTMLElement | undefined | null): HTMLElement | null {
    if (!t) return null;
    if ('string' !== typeof t) return t;
    try {
      return this.doc.querySelector<HTMLElement>(t);
    } catch {
      warnOnce(`"${t}" — неверный CSS-селектор, пропущен.`);
      return null;
    }
  }

  /** По `domain()`, а не по сырому service. */
  private isAddress(): boolean {
    return this.domain() === 'address';
  }

  /** Через getRootNode: в shadow DOM document.activeElement указывает на хост. */
  private hasFocus(): boolean {
    const active = (this.el.getRootNode() as Document).activeElement;
    return Boolean(active) && this.el.contains(active);
  }

  private isOpen(): boolean {
    return Boolean(this.panel) && this.panel?.style.display !== 'none';
  }

  /** Связать с полем-родителем: пока в нём не выбран объект, подсказки этого поля выключены; после выбора поиск идёт внутри выбранного объекта на следующем уровне (drillStep). */
  private bindParent(): void {
    const parent = this.resolve(this.o.parent);
    if (!parent) {
      if ('string' === typeof this.o.parent) {
        warnOnce(`parent="${this.o.parent}" не найден, поле работает само по себе.`);
      }
      return;
    }

    this.disable();
    const onPick = (e: Event): void => {
      const s = (e as CustomEvent<{ suggestion: Suggestion }>).detail?.suggestion;
      if (!s) return;
      this.reset();
      const step = drillStep(s);
      if (!step) {
        this.disable();
        return;
      }
      // Заданный явно `from` не заменяется.
      const derive = this.fromDerived || !this.raw.from;
      const patch: Partial<WidgetOptions> = { locations: { [step.field]: step.fias } };
      if (derive) patch.from = notDeeper(step.bound, this.o.to);
      this.setOptions(patch);
      this.fromDerived = derive;
      this.enable();
    };
    const onDrop = (): void => {
      this.reset();
      this.disable();
    };

    const watch = (node: HTMLElement): (() => void) => {
      node.addEventListener('hintdata:select', onPick);
      node.addEventListener('hintdata:unselect', onDrop);
      return () => {
        node.removeEventListener('hintdata:select', onPick);
        node.removeEventListener('hintdata:unselect', onDrop);
      };
    };
    let node = parent;
    let unwatch = watch(node);

    // Если фреймворк заменил узел родителя, подписка переходит на новый узел на фазе перехвата.
    const selector = 'string' === typeof this.o.parent ? this.o.parent : null;
    const follow = (e: Event): void => {
      if (node.isConnected) return;
      const next = this.resolve(selector);
      if (!next?.contains(e.target as Node)) return;
      unwatch();
      node = next;
      unwatch = watch(node);
    };
    const events = selector ? ['hintdata:select', 'hintdata:unselect'] : [];
    for (const type of events) this.doc.addEventListener(type, follow, true);
    this.parentBound = () => {
      unwatch();
      for (const type of events) this.doc.removeEventListener(type, follow, true);
    };
  }

  /** Разложить выбранную подсказку по соседним полям (опция fill). */
  private spread(s: Suggestion): void {
    if (!this.o.fill) return;
    const isAddress = this.isAddress();
    for (const [alias, target] of Object.entries(this.o.fill)) {
      const el = this.resolve(target);
      if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) continue;
      const value = formatSub(s, [alias], isAddress);
      const isPartyStatus = this.o.service === 'party' && (alias === 'state_status' || alias === 'state.status');
      write(el, isPartyStatus ? (PARTY_STATUS_LABELS[value.toUpperCase()] ?? value) : value);
      notify(el);
    }
  }

  /** Отложенный запрос по вводу. */
  private schedule(): void {
    clearTimeout(this.typing);
    this.typing = setTimeout(() => {
      this.typing = undefined;
      void this.onInput();
    }, this.o.delay);
  }

  /** Отменить отложенный запрос и запрос в полёте. */
  private cancel(): void {
    clearTimeout(this.typing);
    this.typing = undefined;
    this.aborter?.abort();
    this.aborter = null;
  }

  private stop(): void {
    this.cancel();
    this.close();
  }

  private unselect(): void {
    if (null === this.picked) return;
    this.picked = null;
    this.el.dispatchEvent(new CustomEvent('hintdata:unselect', { bubbles: true }));
  }

  /** Очистка по событию родителя; в отличие от clear(), шлёт input и change. */
  private reset(): void {
    const changed = Boolean(this.el.value);
    write(this.el, '');
    this.forget();
    if (changed) notify(this.el);
  }

  /** Заменить часть опций на живом виджете. */
  setOptions(patch: Partial<WidgetOptions>): void {
    if (this.dead) return;
    const prev = this.o;
    this.raw = { ...this.raw, ...patch };
    this.o = resolveOptions(this.raw);
    if ('from' in patch) this.fromDerived = false;
    // Запрос повторяется только при изменении опций запроса; углубление после выбора не прерывается.
    const requery =
      'parent' in patch || QUERY_OPTS.some((k) => JSON.stringify(prev[k]) !== JSON.stringify(this.o[k]));
    if (requery && this.aborter && !this.drilling) {
      this.aborter.abort();
      this.aborter = null;
      this.schedule();
    }
    // Панель пересоздаётся с новыми опциями.
    this.close();
    this.panel?.remove();
    this.panel = null;
    this.items = [];
    this.active = -1;
    // Родитель переподключается только если он изменился.
    if ('parent' in patch) {
      this.parentBound?.();
      this.parentBound = null;
      this.bindParent();
      if (!this.parentBound) this.enable(); // родителя сняли или не нашли: поле самостоятельное
    }
  }

  /** Очистить поле, список и выбор; дочерние поля узнают об этом по hintdata:unselect. */
  clear(): void {
    this.el.value = '';
    this.forget();
  }

  private forget(): void {
    this.items = [];
    this.active = -1;
    this.stop();
    this.unselect();
  }

  /** Временно выключить подсказки, не снимая виджет. */
  disable(): void {
    if (this.dead || this.off) return;
    this.stop();
    this.off = true;
    this.releaseAttrs();
  }

  enable(): void {
    if (this.dead || !this.off) return;
    this.off = false;
    this.takeAttrs();
  }

  /** Снять обработчики, убрать выпадашку, вернуть атрибуты. */
  destroy(): void {
    if (this.dead) return;
    this.close(); // до releaseAttrs
    this.dead = true;
    this.parentBound?.();
    this.parentBound = null;
    this.cancel();
    clearTimeout(this.closing);
    for (const [type, fn] of this.listeners) this.el.removeEventListener(type, fn);
    this.listeners.length = 0;
    const win = this.doc.defaultView ?? window;
    for (const [type, fn, opts] of this.winListeners) win.removeEventListener(type, fn, opts);
    this.winListeners.length = 0;
    this.panel?.remove();
    this.panel = null;
    if (!this.off) this.releaseAttrs();
  }

  /** Сервис запроса: неподдерживаемый заменяется на address с предупреждением. */
  private domain(): Service {
    if ((SUPPORTED as string[]).includes(this.o.service)) return this.o.service as Service;
    warnOnce(
      `service="${this.o.service}" не поддержан виджетом → используем "address". ` +
        'Поддержаны: ' +
        SUPPORTED.join(', '),
    );
    return 'address';
  }

  /** Опции suggest из текущего конфига; extra переопределяет, noBoost отключает гео-буст. */
  private opts(extra: Partial<SuggestOptions> = {}, noBoost = false): SuggestOptions {
    const o: SuggestOptions = { count: this.o.count };
    // Уровни только у address.
    if (this.domain() === 'address') {
      if (this.o.from) o.fromBound = this.o.from as SuggestOptions['fromBound'];
      if (this.o.to) o.toBound = this.o.to as SuggestOptions['toBound'];
    }
    if (this.o.locations) o.locations = this.o.locations;
    if (this.o.geo && this.boost && !noBoost && GEO_SERVICES.has(this.domain())) {
      o.locationsBoost = [this.boost];
    }
    if (this.domain() === 'fio' && this.o.parts) o.parts = this.o.parts;
    return { ...o, ...extra };
  }

  private onFocus(): void {
    this.reopen(); // если в поле есть текст, подсказки показываются сразу
    void this.locate();
  }

  /** Поле с текстом и закрытым списком: запросить и показать (фокус, клик). */
  private reopen(): void {
    if (this.o.demo || this.off) return;
    if (this.el.value.trim().length < this.o.minChars) return;
    if (this.typing || this.aborter || this.isOpen()) return; // уже ищем или открыт
    void this.onInput();
  }

  private async locate(): Promise<void> {
    if (!this.o.geo || this.located || !GEO_SERVICES.has(this.domain())) return;
    this.located = true;
    this.boost = await this.hd.geoBoost();
  }

  private async onInput(): Promise<void> {
    if (this.off) return;
    const q = this.el.value.trim();
    if (q.length < this.o.minChars) {
      this.close();
      return;
    }
    this.drilling = false;
    const items = await this.query(q, this.opts());
    if (items === null) return; // отменён более новым запросом
    this.items = items;
    this.o.onSearchComplete?.(items);
    // Без фокуса список не открывается (blur не придёт); flow открыт всегда.
    if ('flow' === this.o.placement || this.hasFocus()) this.render(q);
    else this.close();
  }

  /** Запрос с отменой предыдущего. null: запрос устарел. */
  private async query(q: string, opts: SuggestOptions): Promise<Suggestion[] | null> {
    this.aborter?.abort();
    const ctrl = new AbortController();
    this.aborter = ctrl;
    try {
      const items = await this.hd.suggest(this.domain(), q, { ...opts, signal: ctrl.signal });
      if (this.aborter !== ctrl) return null;
      this.aborter = null;
      return items;
    } catch (e) {
      if (this.aborter !== ctrl) return null; // отменён: cancel() или более новый запрос
      this.aborter = null;
      this.close(); // сбой запроса: список не показывается
      if (e instanceof HintDataError) {
        // то же для режима data-*, где onError недоступен
        this.el.dispatchEvent(
          new CustomEvent('hintdata:error', {
            bubbles: true,
            detail: { code: e.code, status: e.status, error: e },
          }),
        );
        this.o.onError?.(e);
      }
      return null;
    }
  }

  private render(q: string): void {
    // поле могли убрать из DOM, пока ждал таймер
    if (this.dead || this.off || !this.el.isConnected) return;
    injectStyles(this.doc);
    this.active = -1;
    this.el.removeAttribute('aria-activedescendant');
    // body мог быть заменён вместе с панелью
    if (!this.panel?.isConnected) {
      this.panel = this.doc.createElement('div');
      this.panel.className = 'hd-panel';
      this.panel.id = this.ids.panel;
      this.panel.setAttribute('role', 'listbox');
      this.panel.setAttribute('aria-label', 'Подсказки');
      // Вид задаётся CSS-переменными на .hd-panel; inline только для заданных accent и radius.
      if (this.o.accent) this.panel.style.setProperty('--hd-accent', this.o.accent);
      if (this.o.radius) this.panel.style.setProperty('--hd-rad', this.o.radius);
      this.bindPress(this.panel);
      // inline и flow: список в контейнере поля, иначе на body. Для absolute-панели у контейнера нужен position.
      const flow = 'flow' === this.o.placement;
      if (this.o.inline || flow) {
        this.panel.classList.add('hd-inline');
        const host = this.el.parentElement ?? this.doc.body;
        if (flow) {
          this.panel.classList.add('hd-flow');
        } else if ('static' === (this.doc.defaultView ?? window).getComputedStyle(host).position) {
          host.style.position = 'relative';
        }
        host.appendChild(this.panel);
      } else {
        this.doc.body.appendChild(this.panel);
      }
    }
    if (!this.items.length) {
      // пустой результат показывается только при заданном emptyText
      if (this.o.emptyText) {
        this.panel.innerHTML = `<div class="hd-empty" role="presentation">${esc(this.o.emptyText)}</div>`;
        this.show();
      } else {
        this.close();
      }
      return;
    }
    const ico = this.o.icon
      ? `<span class="hd-ico" aria-hidden="true">${typeof this.o.icon === 'string' ? this.o.icon : ICONS[this.o.service] || ICON}</span>`
      : '';
    const items = this.items
      .map((s, i) => {
        const inner = this.o.formatResult ? this.o.formatResult(s, q) : this.defaultItem(s, q);
        // tabindex=-1: фокус остаётся в поле, активный пункт указывается через aria-activedescendant
        return (
          `<button type="button" class="hd-item" data-i="${i}" tabindex="-1"` +
          ` id="${this.ids.opt}${i}" role="option" aria-selected="false">${ico}${inner}</button>`
        );
      })
      .join('');
    // Предупреждение «адрес не найден» только если запрос оканчивается номером дома и уверенность низкая.
    const top = this.items[0];
    const specific = /(?:^|\s)\d[\d/\-а-яё]*\s*$/i.test(q);
    const low =
      this.o.honest &&
      specific &&
      typeof top?.confidence === 'number' &&
      top.confidence < this.o.honestThreshold;
    const headText = low ? this.o.honestText : this.o.hint;
    const head = headText
      ? `<div class="hd-hint${low ? ' hd-low' : ''}" role="presentation">${esc(headText)}</div>`
      : '';
    this.panel.innerHTML = head + items;
    this.show();
    this.panel.scrollTop = 0;
  }

  /** Разметка пункта по умолчанию: главная строка с подсветкой и строка из `fields`. */
  private defaultItem(s: Suggestion, q: string): string {
    const sub = formatSub(s, this.o.fields, this.isAddress());
    return `<span class="hd-txt"><span class="hd-main">${this.hl(this.labelOf(s), q)}</span>${sub ? `<span class="hd-sub">${esc(sub)}</span>` : ''}</span>`;
  }

  /** Главная строка пункта (опция label): пустой алиас заменяется полным value. */
  private labelOf(s: Suggestion): string {
    if (!this.o.label || this.o.label === 'value') return s.value;
    return formatSub(s, [this.o.label], this.isAddress()) || s.value;
  }

  // flow показывается в потоке, остальные позиционируются у поля
  private show(): void {
    if (!this.panel) return;
    this.el.setAttribute('aria-expanded', 'true');
    if ('flow' === this.o.placement) {
      this.panel.style.display = 'block';
      return;
    }
    this.place();
  }

  /** Отметить активный пункт классом и aria-атрибутами. */
  private markActive(): void {
    if (!this.panel) return;
    const items = this.panel.querySelectorAll<HTMLElement>('.hd-item');
    items.forEach((el, i) => {
      const on = i === this.active;
      el.classList.toggle('hd-active', on);
      el.setAttribute('aria-selected', String(on));
    });
    const cur = this.active >= 0 ? `${this.ids.opt}${this.active}` : null;
    if (cur) this.el.setAttribute('aria-activedescendant', cur);
    else this.el.removeAttribute('aria-activedescendant');
    if (this.active >= 0) this.reveal(items[this.active]);
  }

  /** Прокрутить список до активного пункта; scrollIntoView прокрутил бы и страницу. */
  private reveal(item: HTMLElement | undefined): void {
    const p = this.panel;
    if (!p || !item || item.offsetParent !== p) return; // у flow нет прокрутки
    const head = p.querySelector<HTMLElement>('.hd-hint')?.offsetHeight ?? 0;
    const bottom = item.offsetTop + item.offsetHeight - p.clientHeight;
    if (item.offsetTop - head < p.scrollTop) p.scrollTop = item.offsetTop - head;
    else if (bottom > p.scrollTop) p.scrollTop = bottom;
  }

  // подсветка слов запроса в значении
  private hl(value: string, q: string): string {
    const words = q
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!words.length) return esc(value);
    // поиск в неэкранированном тексте
    return String(value ?? '')
      .split(new RegExp(`(${words.join('|')})`, 'gi'))
      .map((part, i) => (i % 2 ? `<i class="hd-hl">${esc(part)}</i>` : esc(part)))
      .join('');
  }

  /** Спозиционировать панель у поля: auto выбирает сторону по свободному месту, высота ограничивается видимой областью, координаты считаются от offsetParent. */
  private place(): void {
    if (!this.panel) return;
    const p = this.panel;
    const win = this.doc.defaultView ?? window;
    const r = this.el.getBoundingClientRect();
    const gap = 4;
    const edge = 8;
    p.style.display = 'block';
    p.style.maxHeight = '';
    const want = p.offsetHeight;
    const below = win.innerHeight - r.bottom - gap - edge;
    const above = r.top - gap - edge;
    const side: 'bottom' | 'top' =
      'top' === this.o.placement
        ? 'top'
        : 'bottom' === this.o.placement
          ? 'bottom'
          : want <= below || below >= above
            ? 'bottom'
            : 'top';
    const avail = 'bottom' === side ? below : above;
    if (want > avail) p.style.maxHeight = `${Math.max(96, avail)}px`;
    const h = p.offsetHeight;

    let dx = win.scrollX;
    let dy = win.scrollY;
    const op = p.offsetParent;
    if (op instanceof HTMLElement && 'static' !== win.getComputedStyle(op).position) {
      const or = op.getBoundingClientRect();
      const scrolls = op !== this.doc.scrollingElement; // прокрутка документа учтена в rect
      dx = -or.left - op.clientLeft + (scrolls ? op.scrollLeft : 0);
      dy = -or.top - op.clientTop + (scrolls ? op.scrollTop : 0);
    }
    p.style.left = `${r.left + dx}px`;
    p.style.top = `${('bottom' === side ? r.bottom + gap : r.top - h - gap) + dy}px`;
    p.style.width = `${r.width}px`;
  }

  /** Фокус ушёл, а значение не выбрано из подсказок. */
  private reportUnconfirmed(): void {
    if (!this.o.onSelectNothing) return;
    const v = this.el.value.trim();
    if (v && v !== this.picked?.trim()) this.o.onSelectNothing(v);
  }

  /** Одно нажатие выбирает один раз: мышь и перо при нажатии, палец при отпускании без прокрутки. */
  private bindPress(panel: HTMLDivElement): void {
    const win = this.doc.defaultView ?? window;
    let tap: { item: HTMLElement; s: Suggestion; id: number; x: number; y: number } | null = null;
    let taken: HTMLElement | null = null;
    let tapped = false;
    const itemOf = (e: Event): HTMLElement | null => (e.target as Element).closest<HTMLElement>('.hd-item');
    const forget = (): void => {
      tap = null;
      win.removeEventListener('pointerup', release, true);
      win.removeEventListener('pointercancel', release, true);
    };
    const choose = (item: HTMLElement, s: Suggestion | undefined): void => {
      taken = item;
      forget();
      this.select(s);
    };
    const release = (e: PointerEvent): void => {
      if (!tap || e.pointerId !== tap.id) return;
      const { item, s, x, y } = tap;
      forget();
      // pointercancel не приходит, если страница отменяет touchmove
      if ('pointercancel' === e.type) return;
      if (Math.abs(e.clientX - x) > TAP_SLOP || Math.abs(e.clientY - y) > TAP_SLOP) return;
      tapped = true;
      choose(item, s);
    };

    // без Pointer Events (старый Safari) используется mousedown
    panel.addEventListener('onpointerdown' in panel ? 'pointerdown' : 'mousedown', (e) => {
      forget();
      tapped = false;
      const item = itemOf(e);
      if (!item) return;
      // подавляет mousedown и mouseup, чтобы попап сайта не счёл выбор кликом снаружи
      e.preventDefault();
      const { button, clientX: x, clientY: y, pointerId: id, pointerType } = e as PointerEvent;
      const s = this.items[Number(item.dataset.i)];
      // касание не доходит до страницы до выбора
      if ('touch' === pointerType) e.stopPropagation();
      if (!s || button > 0) return;
      if ('touch' !== pointerType) {
        choose(item, s);
        return;
      }
      tap = { item, s, id, x, y };
      // на окне: список мог быть пересобран во время касания
      win.addEventListener('pointerup', release, true);
      win.addEventListener('pointercancel', release, true);
    });
    const ownTouch = (e: Event): void => {
      if (itemOf(e)) e.stopPropagation();
    };
    panel.addEventListener('touchstart', ownTouch, { passive: true });
    // click от касания не должен попасть в элемент под закрытым списком
    panel.addEventListener('touchend', (e) => {
      if (tapped && e.cancelable) e.preventDefault();
      tapped = false;
    });
    // фокус остаётся в поле
    panel.addEventListener('mousedown', (e) => e.preventDefault());
    // click с detail 0 приходит от скринридеров
    panel.addEventListener('click', (e) => {
      const item = itemOf(e);
      if (item && item !== taken && 0 === e.detail) choose(item, this.items[Number(item.dataset.i)]);
    });
  }

  private select(s: Suggestion | undefined): void {
    if (!s || this.dead || this.off) return;
    this.cancel();
    const focused = this.hasFocus();
    write(this.el, this.o.formatSelected ? this.o.formatSelected(s) : this.selectedValue(s));
    this.picked = this.el.value;
    this.emitting = true;
    try {
      this.el.dispatchEvent(
        new CustomEvent('hintdata:select', { bubbles: true, detail: { value: s.value, suggestion: s } }),
      );
      notify(this.el);
      if (null !== this.picked) this.picked = this.el.value; // маска сайта могла изменить значение
    } finally {
      this.emitting = false;
    }
    this.spread(s);
    this.o.onSelect?.(s);
    // onSelect мог снять, выключить, очистить виджет или увести фокус
    if (this.dead || this.off || null === this.picked || (focused && !this.hasFocus())) {
      this.close();
      return;
    }
    // После выбора предлагается следующий уровень адреса.
    void this.drillDown(s);
  }

  /** Значение для поля при выборе (опция selected): пустой алиас заменяется полным value. */
  private selectedValue(s: Suggestion): string {
    const value = s.value ?? '';
    if (!this.o.selected) return value;
    return formatSub(s, [this.o.selected], this.isAddress()) || value;
  }

  private async drillDown(s: Suggestion): Promise<void> {
    // только address, не в demo и не при заданном to
    if (this.o.demo || !this.isAddress() || this.o.to) {
      this.close();
      return;
    }
    const step = drillStep(s);
    if (!step) {
      this.close();
      return;
    }
    // Старый список остаётся на экране, но не выбирается.
    this.items = [];
    this.drilling = true;
    // Поиск ограничен fias выбранного объекта.
    const raw = await this.query(
      s.value,
      this.opts({ fromBound: step.bound, locations: [{ [step.field]: step.fias }] }, true),
    );
    if (raw === null) return;
    const items = raw.filter((it) => it.fias_id !== s.fias_id); // выбранный объект не повторяется в списке
    if (!items.length) {
      this.close();
      return;
    }
    this.items = items;
    this.render('');
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing) return; // Enter и стрелки обрабатывает IME
    const open = this.isOpen();
    // Escape закрывает список и отменяет запрос.
    if (e.key === 'Escape') {
      if (open) e.preventDefault(); // чтобы не закрылся <dialog>
      this.stop();
      return;
    }
    if (!open) return;
    // Enter выбирает активный пункт и не отправляет форму
    if (e.key === 'Enter' && this.active >= 0) {
      e.preventDefault();
      this.select(this.items[this.active]);
      return;
    }
    if (!this.items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.active = (this.active + 1) % this.items.length;
      this.markActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.active = (this.active <= 0 ? this.items.length : this.active) - 1;
      this.markActive();
    }
  }

  private close(): void {
    if (this.panel) this.panel.style.display = 'none';
    if (this.dead || this.off) return; // атрибуты уже возвращены сайту
    this.el.setAttribute('aria-expanded', 'false');
    this.el.removeAttribute('aria-activedescendant');
  }
}
