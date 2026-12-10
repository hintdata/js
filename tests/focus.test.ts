/** Фокус, повторные запросы и setOptions во время запроса. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachHints, type HintsInstance } from '../src/widget/create';
import type { WidgetOptions } from '../src/widget/options';
import { pick, reply, sentBody, typeIn } from './helpers';

const CITY = { value: 'г Тверь', address: { city: 'Тверь' }, components: { city: { fias_id: 'CITY' } } };
const STREET = { value: 'г Тверь, ул Мира', fias_id: 'STREET' };

let fetchMock: ReturnType<typeof vi.fn>;
let input: HTMLInputElement;
let hints: HintsInstance;

const attach = (options: WidgetOptions = {}): void => {
  hints = attachHints(input, { geo: false, ...options });
};
const openList = (): string | undefined =>
  [...document.querySelectorAll<HTMLElement>('.hd-panel')].find((p) => p.style.display !== 'none')
    ?.textContent ?? undefined;
const queries = (): unknown[] => fetchMock.mock.calls.map((_, i) => sentBody(fetchMock, i).query);
/** Ответ через ms: запрос успевает побыть в полёте. */
const slow = (ms: number): void => {
  fetchMock.mockImplementation((_url: string, init: RequestInit) => {
    const { query, from_bound } = JSON.parse(String(init.body)) as { query: string; from_bound?: unknown };
    const items = from_bound ? [STREET] : [{ ...CITY, value: `${CITY.value}: ${query}` }];
    return new Promise((resolve) => setTimeout(() => resolve(reply(items)), ms));
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn().mockResolvedValue(reply([CITY]));
  vi.stubGlobal('fetch', fetchMock);
  document.body.innerHTML = '<input><input id="other">';
  input = document.querySelector('input')!;
});

afterEach(() => {
  hints.destroy();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ['паузы набора', 40],
  ['запроса', 150],
])('короткий уход фокуса во время %s: ищется итоговый текст', async (_name, wait) => {
  slow(100);
  attach();
  await typeIn(input, 'тв', 300);
  await typeIn(input, 'тверь', wait);
  input.blur();
  input.focus();
  await vi.advanceTimersByTimeAsync(400);
  expect(queries().at(-1)).toBe('тверь');
  expect(openList()).toContain(': тверь');
});

describe('setOptions во время запроса', () => {
  it.each<[string, Partial<WidgetOptions>]>([
    ['onSelect', { onSelect: () => undefined }],
    ['те же опции', { service: 'address', count: 7, geo: false }],
  ])('%s: запрос не повторяется', async (_name, patch) => {
    slow(300);
    attach();
    await typeIn(input, 'тв');
    hints.setOptions(patch);
    await vi.advanceTimersByTimeAsync(800);
    expect(queries()).toEqual(['тв']);
    expect(openList()).toContain(': тв');
  });

  it.each<[string, Partial<WidgetOptions>]>([
    ['onSelect', { onSelect: () => undefined }],
    ['locations', { locations: 'Тверская' }],
  ])('%s: углубление продолжается', async (_name, patch) => {
    slow(200);
    attach();
    await typeIn(input, 'тв', 400);
    pick(document.querySelector<HTMLElement>('.hd-item')!);
    await vi.advanceTimersByTimeAsync(30);
    hints.setOptions(patch);
    await vi.advanceTimersByTimeAsync(800);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(openList()).toContain('ул Мира');
  });
});

it('onSelect увёл фокус внутри shadow DOM: углубления нет', async () => {
  const root = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
  root.innerHTML = '<input><input>';
  const [first, second] = root.querySelectorAll('input');
  input = first;
  attach({ onSelect: () => second.focus() });
  await typeIn(input, 'тв');
  pick(document.querySelector<HTMLElement>('.hd-item')!);
  await vi.advanceTimersByTimeAsync(200);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

describe('input у поля без фокуса', () => {
  const autofill = async (): Promise<void> => {
    document.getElementById('other')!.focus();
    input.value = 'тверь';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
  };

  it('onSearchComplete есть, списка нет', async () => {
    const done = vi.fn();
    attach({ onSearchComplete: done });
    await autofill();
    expect(done).toHaveBeenCalledWith([CITY]);
    expect(openList()).toBeUndefined();
  });

  it('flow показывает список', async () => {
    attach({ placement: 'flow' });
    await autofill();
    expect(openList()).toContain('Тверь');
  });

  it('input, затем focus: список открывается одним запросом', async () => {
    attach();
    input.value = 'тверь';
    input.dispatchEvent(new Event('input'));
    input.focus();
    await vi.advanceTimersByTimeAsync(200);
    expect(openList()).toContain('Тверь');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
