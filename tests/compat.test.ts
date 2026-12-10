/** Чужие атрибуты, управляемые поля фреймворков, родитель по селектору. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachHints, type HintsInstance } from '../src/widget/create';
import type { WidgetOptions } from '../src/widget/options';
import { pick, reply, sentBody, typeIn } from './helpers';

const CITY = {
  value: 'г Тверь',
  address: { city: 'Тверь', region: 'Тверская обл' },
  components: { city: { fias_id: 'CITY' } },
};

let fetchMock: ReturnType<typeof vi.fn>;
let made: HintsInstance[];

const el = <T extends Element = HTMLInputElement>(html = '<input>'): T => {
  document.body.insertAdjacentHTML('beforeend', html);
  return document.body.lastElementChild as T;
};
const attach = (input: HTMLInputElement | HTMLTextAreaElement, options: WidgetOptions = {}) => {
  const hints = attachHints(input, { geo: false, ...options });
  made.push(hints);
  return hints;
};
const pickFirst = (): void => {
  const open = [...document.querySelectorAll<HTMLElement>('.hd-panel')].find(
    (p) => p.style.display !== 'none',
  );
  pick(open!.querySelector<HTMLElement>('.hd-item')!);
};

/** Как React: value подменён на самом поле, input с тем же значением игнорируется. */
function track(field: HTMLInputElement | HTMLTextAreaElement): () => string {
  const proto =
    field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const native = Object.getOwnPropertyDescriptor(proto, 'value')!;
  let seen = field.value;
  let state = field.value;
  Object.defineProperty(field, 'value', {
    configurable: true,
    get: () => native.get!.call(field) as string,
    set: (value: string) => {
      seen = value;
      native.set!.call(field, value);
    },
  });
  field.addEventListener('input', () => {
    const value = native.get!.call(field) as string;
    if (value === seen) return;
    seen = value;
    state = value;
  });
  return () => state;
}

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

describe('атрибут, который сайт сменил сам', () => {
  it('переживает disable, enable и destroy', () => {
    const input = el('<input autocomplete="street-address">');
    const hints = attach(input);
    input.setAttribute('autocomplete', 'new-password');
    hints.disable();
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    hints.enable();
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    hints.destroy();
    expect(input.getAttribute('autocomplete')).toBe('new-password');
  });

  it('не занимается снова, если сменён у выключенного виджета', () => {
    const input = el();
    const hints = attach(input);
    hints.disable();
    input.setAttribute('autocomplete', 'new-password');
    hints.enable();
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    expect(input.getAttribute('role')).toBe('combobox');
  });

  it('destroy с открытым списком возвращает aria-атрибуты', async () => {
    const input = el('<input aria-expanded="mixed">');
    const hints = attach(input);
    await typeIn(input, 'тв');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    hints.destroy();
    expect(input.getAttribute('aria-expanded')).toBe('mixed');
  });
});

describe('управляемые поля', () => {
  it('выбор и fill видны фреймворку', async () => {
    const [input, zip, note] = [el(), el(), el<HTMLTextAreaElement>('<textarea></textarea>')];
    const [valueOf, zipOf, noteOf] = [track(input), track(zip), track(note)];
    attach(input, { to: 'city', fill: { city: zip, region: note } });
    await typeIn(input, 'тв');
    pickFirst();
    expect([valueOf(), zipOf(), noteOf()]).toEqual(['г Тверь', 'Тверь', 'Тверская обл']);
  });

  it('сброс дочернего поля виден фреймворку', async () => {
    const [city, street] = [el(), el('<input value="старая улица">')];
    const streetOf = track(street);
    attach(city, { to: 'city' });
    attach(street, { parent: city });
    await typeIn(city, 'тв');
    pickFirst();
    expect([street.value, streetOf()]).toEqual(['', '']);
  });

  it('формат маски по input не считается правкой выбора', async () => {
    const input = el();
    const missed = vi.fn();
    input.addEventListener('input', () => (input.value = input.value.toUpperCase()));
    attach(input, { to: 'city', onSelectNothing: missed });
    await typeIn(input, 'тв');
    pickFirst();
    input.blur();
    expect(missed).not.toHaveBeenCalled();
  });
});

describe('родитель по селектору', () => {
  it('связь переживает замену узла родителя', async () => {
    const box = el<HTMLDivElement>('<div><input id="city"></div>');
    const street = el();
    attach(box.querySelector('input')!, { to: 'city' });
    attach(street, { parent: '#city' });
    box.innerHTML = '<input id="city">';
    const next = box.querySelector('input')!;
    attach(next, { to: 'city' });
    await typeIn(next, 'тв');
    pickFirst();
    await typeIn(street, 'мира');
    expect(sentBody(fetchMock)).toMatchObject({ query: 'мира', locations: [{ city_fias_id: 'CITY' }] });
  });

  it('узел на месте: другое поле под тем же селектором не перехватывает связь', async () => {
    const [first, second, street] = [el('<input class="city">'), el('<input class="city">'), el()];
    attach(first, { to: 'city' });
    attach(second, { to: 'city' });
    attach(street, { parent: '.city' });
    await typeIn(second, 'тв');
    pickFirst();
    expect(street.getAttribute('role')).toBeNull();
  });

  it('обёртка родителя принимает выбор поля внутри', async () => {
    const box = el<HTMLDivElement>('<div id="box"><input></div>');
    const street = el();
    attach(box.querySelector('input')!, { to: 'city' });
    attach(street, { parent: '#box' });
    await typeIn(box.querySelector('input')!, 'тв');
    pickFirst();
    expect(street.getAttribute('role')).toBe('combobox');
  });

  it('setOptions с ненайденным родителем оставляет поле рабочим', async () => {
    const [city, street] = [el(), el()];
    const hints = attach(street, { parent: city });
    hints.setOptions({ parent: '#none' });
    await typeIn(street, 'мира');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
