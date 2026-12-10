import { vi } from 'vitest';

export const reply = (suggestions: unknown[]) =>
  ({ ok: true, status: 200, json: async () => ({ suggestions }) }) as Response;

/** Событие указателя: PointerEvent в jsdom нет. */
export function pointer(
  node: Element,
  type: string,
  { pointerType = 'mouse', x = 0, y = 0, button = 0 } = {},
): boolean {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  return node.dispatchEvent(e);
}

/** Выбор пункта мышью. */
export function pick(item: HTMLElement): void {
  pointer(item, 'pointerdown');
  pointer(item, 'pointerup');
  item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
}

/** Ввод и ожидание ответа. */
export async function typeIn(el: HTMLInputElement, text: string, wait = 150): Promise<void> {
  el.focus(); // список рисуется только у поля с фокусом
  el.value = text;
  el.dispatchEvent(new Event('input'));
  await vi.advanceTimersByTimeAsync(wait);
}

export const sentBody = (fetchMock: ReturnType<typeof vi.fn>, i = -1): Record<string, unknown> =>
  JSON.parse(String((fetchMock.mock.calls.at(i)?.[1] as RequestInit).body)) as Record<string, unknown>;
