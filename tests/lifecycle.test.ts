/** Атрибуты поля, отмена запросов и цепочка связанных полей. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachHints, type HintsInstance } from '../src/widget/create';
import { pick, reply, sentBody, typeIn } from './helpers';

const CITY = { value: 'г Тверь', address: { city: 'Тверь' }, components: { city: { fias_id: 'CITY' } } };
const STREET = {
  value: 'г Тверь, ул Советская',
  address: { city: 'Тверь', street: 'Советская' },
  components: { street: { fias_id: 'STREET' } },
};
const VILLAGE = {
  value: 'с Медное',
  address: { settlement: 'Медное' },
  components: { settlement: { fias_id: 'VILLAGE' } },
};

let fetchMock: ReturnType<typeof vi.fn>;
let made: HintsInstance[];

const el = (html = '<input>'): HTMLInputElement => {
  document.body.insertAdjacentHTML('beforeend', html);
  return document.body.lastElementChild as HTMLInputElement;
};
const attach = (...args: Parameters<typeof attachHints>): HintsInstance => {
  const hints = attachHints(args[0], { geo: false, ...args[1] });
  made.push(hints);
  return hints;
};
const attrs = (input: Element): string[] => [...input.attributes].map((a) => `${a.name}=${a.value}`).sort();
const openList = (): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('.hd-panel')].find((p) => p.style.display !== 'none');
const pickFirst = (): void => pick(openList()!.querySelector<HTMLElement>('.hd-item')!);

beforeEach(() => {
  vi.useFakeTimers();
  made = [];
  fetchMock = vi.fn().mockResolvedValue(reply([CITY]));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  made.forEach((hints) => hints.destroy());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each([
  ['без атрибутов', '<input>'],
  ['со своими атрибутами', '<input autocomplete="street-address" role="searchbox" aria-controls="mine">'],
])('атрибуты поля %s', (_name, html) => {
  it('disable возвращает их сайту, enable занимает снова', async () => {
    const input = el(html);
    const before = attrs(input);
    const hints = attach(input);
    await typeIn(input, 'тверь');

    hints.disable();
    expect(attrs(input)).toEqual(before);
    input.dispatchEvent(new Event('blur'));
    await vi.advanceTimersByTimeAsync(200);
    expect(attrs(input)).toEqual(before);

    hints.enable();
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('false');

    hints.disable();
    expect(attrs(input)).toEqual(before);
  });

  it.each(['включённого', 'выключенного'])('destroy %s виджета возвращает их', (state) => {
    const input = el(html);
    const before = attrs(input);
    const hints = attach(input);
    if (state === 'выключенного') hints.disable();
    hints.destroy();
    hints.enable();
    expect(attrs(input)).toEqual(before);
  });
});

it('destroy выключенного виджета не затирает значение, которое сайт задал позже', () => {
  const input = el('<input autocomplete="street-address">');
  const hints = attach(input);
  hints.disable();
  input.setAttribute('autocomplete', 'address-line1');
  hints.destroy();
  expect(input.getAttribute('autocomplete')).toBe('address-line1');
});

describe('ответ после отмены не открывает список', () => {
  it.each<[string, (input: HTMLInputElement, hints: HintsInstance) => void]>([
    ['blur', (input) => input.dispatchEvent(new Event('blur'))],
    ['Esc', (input) => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['clear', (_input, hints) => hints.clear()],
    ['disable', (_input, hints) => hints.disable()],
    [
      'короткий ввод',
      (input) => {
        input.value = '';
        input.dispatchEvent(new Event('input'));
      },
    ],
  ])('%s', async (_name, act) => {
    fetchMock.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(reply([CITY])), 300)),
    );
    const input = el();
    const hints = attach(input);
    await typeIn(input, 'тверь');
    act(input, hints);
    await vi.advanceTimersByTimeAsync(500);
    expect(openList()).toBeUndefined();
  });
});

it('старый хэндл не снимает с учёта новый виджет', async () => {
  const input = el();
  const stale = attach(input);
  attach(input);
  stale.destroy();
  attach(input);
  await typeIn(input, 'тверь');
  expect(document.querySelectorAll('.hd-panel')).toHaveLength(1);
});

it('подсветка не ломает экранированный текст', async () => {
  fetchMock.mockResolvedValue(reply([{ value: 'АО "R&D" amp quot' }]));
  const input = el();
  attach(input);
  await typeIn(input, 'amp quot');
  expect(document.querySelector('.hd-main')?.textContent).toBe('АО "R&D" amp quot');
});

describe('цепочка полей', () => {
  it('смена города сбрасывает и внуков', async () => {
    const [city, street, house] = [el(), el(), el()];
    attach(city, { to: 'city' });
    attach(street, { to: 'street', parent: city });
    attach(house, { to: 'house', parent: street });

    await typeIn(city, 'тверь');
    pickFirst();
    fetchMock.mockResolvedValue(reply([STREET]));
    await typeIn(street, 'советская');
    pickFirst();
    house.value = '5';

    city.value = 'торжок';
    city.dispatchEvent(new Event('input'));
    expect(house.value).toBe('');
  });

  it('выведенный уровень меняется вместе с родителем', async () => {
    const [place, child] = [el(), el()];
    attach(place, { to: 'settlement' });
    attach(child, { parent: place });

    await typeIn(place, 'тверь');
    pickFirst();
    fetchMock.mockResolvedValue(reply([VILLAGE]));
    await typeIn(place, 'медное');
    pickFirst();
    await typeIn(child, '5');

    expect(sentBody(fetchMock)).toMatchObject({ from_bound: { value: 'house' } });
  });

  it('выведенный уровень не уходит глубже to', async () => {
    const [place, street] = [el(), el()];
    attach(place, { to: 'settlement' });
    attach(street, { to: 'street', parent: place });

    fetchMock.mockResolvedValue(reply([VILLAGE]));
    await typeIn(place, 'медное');
    pickFirst();
    await typeIn(street, 'советская');

    expect(sentBody(fetchMock)).toMatchObject({
      from_bound: { value: 'street' },
      to_bound: { value: 'street' },
      locations: [{ settlement_fias_id: 'VILLAGE' }],
    });
  });
});
