/** Выбор указателем: одно нажатие — один выбор, прокрутка не выбирает. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachHints, type HintsInstance } from '../src/widget/create';
import { pick, pointer, reply, typeIn } from './helpers';

const CITY = { value: 'г Тверь', address: { city: 'Тверь' }, components: { city: { fias_id: 'CITY' } } };

let input: HTMLInputElement;
let hints: HintsInstance;
let selected: number;
let fetchMock: ReturnType<typeof vi.fn>;

const item = (): HTMLElement => document.querySelector<HTMLElement>('.hd-item')!;
const click = (node: Element, detail: number): boolean =>
  node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));

beforeEach(async () => {
  vi.useFakeTimers();
  selected = 0;
  fetchMock = vi.fn().mockResolvedValue(reply([CITY]));
  vi.stubGlobal('fetch', fetchMock);
  document.body.innerHTML = '<input>';
  input = document.querySelector('input')!;
  hints = attachHints(input, { geo: false, onSelect: () => selected++ });
  await typeIn(input, 'тв');
});

afterEach(() => {
  hints.destroy();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('мышь и перо', () => {
  it.each(['mouse', 'pen'])('%s выбирает при нажатии, отменив mousedown и mouseup', (pointerType) => {
    expect(pointer(item(), 'pointerdown', { pointerType })).toBe(false);
    expect(selected).toBe(1);
  });

  it('правая кнопка не выбирает', () => {
    expect(pointer(item(), 'pointerdown', { button: 2 })).toBe(false);
    expect(selected).toBe(0);
  });

  it('click с detail 0 после нажатия не выбирает второй раз', () => {
    const node = item();
    pointer(node, 'pointerdown');
    pointer(node, 'mousedown');
    click(node, 0);
    expect(selected).toBe(1);
  });

  it('click без нажатия (скринридер) выбирает', () => {
    click(item(), 0);
    expect(selected).toBe(1);
  });

  it('второй клик, пока грузится продолжение, не повторяет выбор и запрос', async () => {
    fetchMock.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(reply([])), 300)));
    const node = item();
    const before = fetchMock.mock.calls.length;
    pick(node);
    await vi.advanceTimersByTimeAsync(50);
    pick(node);
    await vi.advanceTimersByTimeAsync(400);
    expect(selected).toBe(1);
    expect(fetchMock.mock.calls.length - before).toBe(1);
  });

  it('повторный Enter, пока грузится продолжение, не отправляет форму', () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const key = (name: string): boolean =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
    key('ArrowDown');
    key('Enter');
    expect(key('Enter')).toBe(false);
    expect(selected).toBe(1);
  });
});

describe('палец', () => {
  const touch = (type: string, y = 0): boolean => pointer(item(), type, { pointerType: 'touch', y });

  it('выбирает, когда отпущен, и гасит click от касания', () => {
    expect(touch('pointerdown')).toBe(false);
    expect(selected).toBe(0);
    touch('pointerup', 4);
    expect(selected).toBe(1);
    const end = new Event('touchend', { bubbles: true, cancelable: true });
    expect(item().dispatchEvent(end)).toBe(false);
  });

  it('прокрутка (pointercancel) не выбирает', () => {
    touch('pointerdown');
    touch('pointercancel');
    touch('pointerup');
    expect(selected).toBe(0);
  });

  it('список пересобран, пока палец на пункте: отпускание всё равно выбирает', () => {
    touch('pointerdown');
    hints.setOptions({ onSelect: () => selected++ }); // перерисовка фреймворка
    pointer(document.body, 'pointerup', { pointerType: 'touch' });
    expect(selected).toBe(1);
  });

  it('список пересобран, палец прокрутил страницу: выбора нет', () => {
    touch('pointerdown');
    hints.setOptions({});
    pointer(document.body, 'pointercancel', { pointerType: 'touch' });
    pointer(document.body, 'pointerup', { pointerType: 'touch' });
    expect(selected).toBe(0);
  });

  it('смещение при отменённом страницей touchmove не выбирает', () => {
    touch('pointerdown');
    touch('pointerup', 60);
    expect(selected).toBe(0);
  });

  it.each(['pointerdown', 'touchstart'])(
    'попап, который снимает поле по %s снаружи, не отменяет выбор',
    (type) => {
      const outside = (): void => hints.destroy();
      document.addEventListener(type, outside, { once: true });
      const node = item();
      pointer(node, 'pointerdown', { pointerType: 'touch' });
      node.dispatchEvent(new Event('touchstart', { bubbles: true, cancelable: true }));
      pointer(node, 'pointerup', { pointerType: 'touch' });
      document.removeEventListener(type, outside);
      expect(selected).toBe(1);
    },
  );
});
