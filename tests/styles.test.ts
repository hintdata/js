/** Стили: один <style> на документ. */
import { expect, it } from 'vitest';
import { injectStyles } from '../src/widget/styles';

it('два документа попеременно: в каждом один <style>', () => {
  const frame = document.implementation.createHTMLDocument('frame');
  for (let i = 0; i < 3; i++) {
    injectStyles(document);
    injectStyles(frame);
  }
  const count = (doc: Document): number => doc.querySelectorAll('#hd-widget-styles').length;
  expect([count(document), count(frame)]).toEqual([1, 1]);
});
