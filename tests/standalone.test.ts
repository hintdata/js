/**
 * window.hintData.attachHints наследует ключ и url скрипта, как автоскан. В jsdom document.currentScript равен null,
 * поэтому проверяется только window.HINTDATA_KEY.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Ключ задаётся до импорта модуля.
(window as unknown as { HINTDATA_KEY?: string }).HINTDATA_KEY = 'pk_test';

import '../src/standalone';

interface HintsInstance {
  destroy(): void;
}
interface HintDataGlobal {
  scan(root?: ParentNode): void;
  attachHints(input: HTMLInputElement, options?: Record<string, unknown>): HintsInstance;
}
const hintData = (): HintDataGlobal => (window as unknown as { hintData: HintDataGlobal }).hintData;

let fetchMock: ReturnType<typeof vi.fn>;
let input: HTMLInputElement;
let hints: HintsInstance | undefined;

const reply = () => ({ ok: true, status: 200, json: async () => ({ suggestions: [] }) }) as Response;

async function type(text: string, wait = 150): Promise<void> {
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await vi.advanceTimersByTimeAsync(wait);
  await Promise.resolve();
  await Promise.resolve();
}

/** headers в fetch передаются обычным объектом: authorization ищется без учёта регистра. */
function authHeader(i = 0): string | undefined {
  const headers = (fetchMock.mock.calls[i][1] as RequestInit).headers as Record<string, string>;
  return Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
}

const suggested = (): number =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes('/suggest/')).length;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn().mockResolvedValue(reply());
  vi.stubGlobal('fetch', fetchMock);
  input = document.createElement('input');
  document.body.appendChild(input);
});

afterEach(() => {
  hints?.destroy();
  hints = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('window.hintData.attachHints — дефолты ключа со скрипта (window.HINTDATA_KEY)', () => {
  it('ключ, выставленный до импорта модуля, уходит в Authorization', async () => {
    hints = hintData().attachHints(input, { geo: false });
    await type('мясницкая');
    expect(authHeader()).toBe('Token pk_test');
  });

  it('ключ, выставленный после импорта и до attach, тоже подхватывается', async () => {
    (window as unknown as { HINTDATA_KEY?: string }).HINTDATA_KEY = 'pk_later';
    hints = hintData().attachHints(input, { geo: false });
    await type('мясницкая');
    expect(authHeader()).toBe('Token pk_later');
  });

  it('явный key в опциях сильнее глобального', async () => {
    (window as unknown as { HINTDATA_KEY?: string }).HINTDATA_KEY = 'pk_global';
    hints = hintData().attachHints(input, { geo: false, key: 'pk_explicit' });
    await type('мясницкая');
    expect(authHeader()).toBe('Token pk_explicit');
  });
});

describe('автоскан', () => {
  it('не заменяет ручной виджет на размеченном поле', async () => {
    input.setAttribute('data-hintdata', 'address');
    hints = hintData().attachHints(input, { geo: false, key: 'pk_manual' });
    document.body.appendChild(document.createElement('span'));
    await vi.advanceTimersByTimeAsync(0);
    await type('мясницкая');
    expect(authHeader()).toBe('Token pk_manual');
  });

  it('ручной виджет дополняет data-* поля, а не заменяет их', async () => {
    input.setAttribute('data-hintdata', 'party');
    input.setAttribute('data-key', 'pk_markup');
    input.setAttribute('data-count', '3');
    hints = hintData().attachHints(input, { geo: false, key: undefined, onSelect: () => undefined });
    await type('ромашка');
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/suggest\/party$/);
    expect(authHeader()).toBe('Token pk_markup');
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toMatchObject({ count: 3 });
  });

  it('destroy поля вне DOM не мешает подключить его после вставки', async () => {
    input.remove();
    input.setAttribute('data-hintdata', 'party');
    input.setAttribute('data-geo', 'false');
    hintData().attachHints(input).destroy();
    document.body.appendChild(input);
    await vi.advanceTimersByTimeAsync(0);
    await type('ромашка');
    expect(suggested()).toBe(1);
  });

  it('destroy до автоскана не мешает ему подключить поле', async () => {
    input.setAttribute('data-hintdata', 'party');
    input.setAttribute('data-geo', 'false');
    hintData().attachHints(input).destroy();
    hintData().scan();
    await type('ромашка');
    expect(suggested()).toBe(1);
  });

  it('после destroy подключённого автосканом поля виджет не возвращается', async () => {
    input.setAttribute('data-hintdata', 'party');
    input.setAttribute('data-geo', 'false');
    hintData().scan();
    hintData().attachHints(input).destroy();
    hintData().scan();
    await type('ромашка');
    expect(suggested()).toBe(0);
  });

  it('подключает веб-компонент с value, в том числе зарегистрированный позже', async () => {
    const field = document.createElement('late-field') as HTMLElement & { value?: string };
    field.setAttribute('data-hintdata', 'party');
    field.tabIndex = 0;
    document.body.appendChild(field);
    await vi.advanceTimersByTimeAsync(0);
    expect(field.getAttribute('role')).toBeNull();

    customElements.define(
      'late-field',
      class extends HTMLElement {
        value = '';
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(field.getAttribute('role')).toBe('combobox');
  });

  it.each(['button', 'select', 'li', 'div', 'plain-wrapper'])('не трогает <%s>', async (tag) => {
    const node = document.createElement(tag);
    node.setAttribute('data-hintdata', 'address');
    document.body.appendChild(node);
    await vi.advanceTimersByTimeAsync(0);
    expect(node.getAttribute('role')).toBeNull();
  });
});

describe('повторная загрузка скрипта', () => {
  it('та же копия не заводит второй виджет и не подменяет window.hintData', async () => {
    const first = hintData();
    vi.resetModules();
    await import('../src/standalone');
    expect(hintData()).toBe(first);
  });
});
