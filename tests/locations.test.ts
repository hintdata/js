/** Условие территории, которое API не применит, должно быть видно разработчику сайта. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { attachHints as Attach, HintsInstance } from '../src/widget/create';
import type { HintData as Client } from '../src/core/client';
import type { SuggestOptions, Service } from '../src/core/types';
import { reply, sentBody, typeIn } from './helpers';

let attachHints: typeof Attach;
let HintData: typeof Client;
let hints: HintsInstance | undefined;
let warn: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  // предупреждение один раз на страницу: каждому тесту нужна новая
  vi.resetModules();
  ({ attachHints } = await import('../src/widget/create'));
  ({ HintData } = await import('../src/core/client'));
  warn = vi.fn();
  vi.spyOn(console, 'warn').mockImplementation(warn);
  fetchMock = vi.fn().mockResolvedValue(reply([]));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  hints?.destroy();
  hints = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('виджет', () => {
  it.each([
    ['строка', 'Москва', undefined],
    ['объект', { city: 'Казань' }, [{ city: 'Казань' }]],
    ['массив', [{ region: 'Москва' }], [{ region: 'Москва' }]],
  ])('party, %s: запрос прежний, предупреждение одно на весь набор', async (_form, locations, sent) => {
    vi.useFakeTimers();
    const input = document.body.appendChild(document.createElement('input'));
    hints = attachHints(input, { service: 'party', geo: false, locations });
    for (const text of ['ром', 'рома', 'ромаш']) await typeIn(input, text);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sentBody(fetchMock).locations).toEqual(sent);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).toMatch(/^\[hintdata\] locations.*party/);
  });
});

describe('клиент', () => {
  const suggest = async (service: Service, options: unknown): Promise<void> => {
    const hd = new HintData('k', { noCache: true });
    await hd.suggest(service, 'запрос', options as SuggestOptions);
    await hd.suggest(service, 'запрос 2', options as SuggestOptions);
  };

  it.each([
    ['party', { locations: [{ region: 'Москва' }] }],
    ['party', { locations: [{ kladr_id: '7' }] }],
    ['party', { locations: ['77'] }],
    ['party', { locationsBoost: [{ city_fias_id: 'x' }] }],
    ['address', { locations: [{ town: 'Тверь' }] }],
    ['address', { locations: [{}] }],
    ['address', { locations: { city: 'Тверь' } }],
    ['address', { locations: Array.from({ length: 21 }, () => ({ city: 'Тверь' })) }],
    ['address', { locationsBoost: [{ city: 'Тверь' }] }],
    ['bank', { locations: [{ city: 'Тверь' }] }],
  ])('%s %j: предупреждает один раз', async (service, options) => {
    await suggest(service as Service, options);
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([
    ['party', { locations: [{ region: '77' }, { region: 50 }, { kladr_id: '7700000000000' }] }],
    ['party', { locationsBoost: [{ kladr_id: '77' }] }],
    ['address', { locations: [{ city: 'Тверь', region_type_full: 'область' }, { city_fias_id: 'x' }] }],
    ['address', { locationsBoost: [{ kladr_id: '77' }, { city_fias_id: 'x' }] }],
    ['bank', { locations: [], locationsBoost: [] }],
  ])('%s %j: молчит', async (service, options) => {
    await suggest(service as Service, options);
    expect(warn).not.toHaveBeenCalled();
  });
});
