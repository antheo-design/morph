import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { render, type NativeElement, type RenderOptions } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';
import { moving, near, type Moving } from './moving.js';

/* Embla on a phone. Nothing is laid out in these tests, so each says where the slides stand: one after the other in a box of 300. */

const HEAD = `import { useCallback, useEffect, useState } from 'react';
import useEmblaCarousel, { type UseEmblaCarouselType } from 'embla-carousel-react';
import type { EmblaCarouselType, EmblaOptionsType } from 'embla-carousel';
import Autoplay from 'embla-carousel-autoplay';
const quiet = () => {};
const nothing = {};
const NAMES = ['one', 'two', 'three', 'four', 'five'];
`;

/** A box of `room` with slides that are `size` long, all in one line. */
const layout = (size = 300, room = 300): NonNullable<RenderOptions['layout']> => (view) => {
  const id = String(view.props['testID'] ?? '');
  return id.startsWith('slide-') ? { x: Number(id.slice(6)) * size, y: 0, width: size, height: 100 } : { x: 0, y: 0, width: room, height: 100 };
};

const carousel = (options: string, given: { size?: number; props?: Record<string, unknown>; plugins?: string; more?: string } = {}): Promise<Moving> =>
  moving(`${HEAD}
export default function Cards({ tell = quiet, on = nothing }: { tell?: (...said: unknown[]) => void; on?: EmblaOptionsType }) {
  const [emblaRef, emblaApi] = useEmblaCarousel({ ...(${options}), ...on }, ${given.plugins ?? '[]'});
  const [at, setAt] = useState({ index: 0, count: 0, prev: false, next: false });
  const look = useCallback((api: EmblaCarouselType) => setAt({ index: api.selectedScrollSnap(), count: api.scrollSnapList().length, prev: api.canScrollPrev(), next: api.canScrollNext() }), []);
  useEffect(() => {
    if (!emblaApi) return;
    look(emblaApi);
    emblaApi.on('select', look).on('reInit', look);
    for (const name of ['select', 'settle', 'pointerDown', 'pointerUp', 'slidesInView'] as const) emblaApi.on(name, (api, event) => tell(event, api.selectedScrollSnap(), api.slidesInView()));
    return () => { emblaApi.off('select', look).off('reInit', look); };
  }, [emblaApi, look, tell]);
  return <div>
    <div data-testid="view" className="overflow-hidden" ref={emblaRef}>
      <div data-testid="row" className="flex">{NAMES.map((name, i) => <div key={name} data-testid={\`slide-\${i}\`} className="min-w-0 flex-[0_0_100%]">{name}</div>)}</div>
    </div>
    <button disabled={!at.prev} onClick={() => emblaApi?.scrollPrev()}>back</button><button disabled={!at.next} onClick={() => emblaApi?.scrollNext()}>on</button>
    <button onClick={() => emblaApi?.scrollTo(3)}>fourth</button><p>{at.index + 1} of {at.count}</p>${given.more ?? ''}
  </div>;
}`, { layout: layout(given.size), props: given.props ?? {} });

const faults = (screen: Moving): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
const row = (screen: Moving): number => Number(screen.at('row', 'translateX') ?? 0) + 0;
/** Where a slide is seen: its place, the way of the row, and its own round of a loop. */
const seen = (screen: Moving, i: number, size = 300): number => i * size + row(screen) + Number(screen.at(`slide-${i}`, 'translateX') ?? 0);

test('buttons and a finger move the row, and whoever listens hears of it', needsKit, async () => {
  const said: unknown[][] = [];
  const screen = await carousel("{ align: 'start' }", { props: { tell: (...one: unknown[]) => said.push(one) } });
  assert.deepEqual(faults(screen), []);
  assert.match(screen.text(), /1 of 5/);
  assert.equal(screen.get({ role: 'button', name: 'back' }).states.disabled, true);
  await screen.press({ role: 'button', name: 'on' });
  await screen.advance(1000);
  assert.equal(row(screen), -300);
  assert.match(screen.text(), /2 of 5/);
  await screen.press({ role: 'button', name: 'fourth' });
  await screen.advance(1000);
  assert.equal(row(screen), -900);
  assert.deepEqual(said.filter(([event]) => event !== 'slidesInView').map(([event, index]) => [event, index]), [['select', 1], ['settle', 1], ['select', 3], ['settle', 3]]);
  assert.equal(String(said.findLast(([event]) => event === 'slidesInView')?.[2]), '3');
  // a flick goes on by one, a slow short pull comes back
  await screen.pan({ testID: 'view' }, { dx: 80, steps: 8, ms: 120 });
  await screen.advance(1000);
  assert.equal(row(screen), -600);
  await screen.pan({ testID: 'view' }, { dx: -100, steps: 10, ms: 1000 });
  await screen.advance(1000);
  assert.equal(row(screen), -600);
  assert.deepEqual(said.filter(([event]) => /^pointer/.test(String(event))).length, 4);
  await screen.press({ role: 'button', name: 'fourth' });
  await screen.press({ role: 'button', name: 'on' });
  await screen.advance(1000);
  assert.equal(screen.get({ role: 'button', name: 'on' }).states.disabled, true);
  // past the end it gives way and comes back
  await screen.pan({ testID: 'view' }, { dx: -100, steps: 10, ms: 200 });
  near(row(screen), -1200 - 100 ** 0.85, 4);
  await screen.advance(1000);
  assert.equal(row(screen), -1200);
});

test('slides are held at the ends, stand in the middle, and go in groups', needsKit, async () => {
  // two and a half are seen: 5 of 120 are 600 long, so 300 is as far as it goes
  const middle = await carousel('{}', { size: 120 });
  assert.match(middle.text(), /1 of 5/);
  await middle.press({ role: 'button', name: 'on' });
  await middle.advance(1000);
  assert.equal(row(middle), -(120 - 90));
  await middle.press({ role: 'button', name: 'fourth' });
  await middle.advance(1000);
  assert.equal(row(middle), -(3 * 120 - 90));
  await middle.press({ role: 'button', name: 'on' });
  await middle.advance(1000);
  assert.equal(row(middle), -300);
  const pairs = await carousel("{ align: 'start', slidesToScroll: 'auto' }", { size: 150 });
  assert.match(pairs.text(), /1 of 3/);
  await pairs.press({ role: 'button', name: 'on' });
  await pairs.advance(1000);
  assert.equal(row(pairs), -300);
  // other options while it is on the screen
  await pairs.update({ on: { slidesToScroll: 1, containScroll: false } });
  await pairs.advance(100);
  assert.match(pairs.text(), /of 5/);
});

test('a loop goes on past the last slide, by itself, until a finger comes', needsKit, async () => {
  const screen = await carousel('{ loop: true }', { plugins: '[Autoplay({ delay: 1000 })]' });
  assert.deepEqual(faults(screen), []);
  await screen.advance(50);
  // the last one stands before the first
  assert.deepEqual([seen(screen, 4), seen(screen, 0), seen(screen, 1)], [-300, 0, 300]);
  for (let i = 0; i < 5; i++) await screen.advance(1050);
  await screen.advance(400);
  assert.match(screen.text(), /1 of 5/);
  assert.equal(row(screen), -1500);
  assert.deepEqual([seen(screen, 4), seen(screen, 0), seen(screen, 1)], [-300, 0, 300]);
  await screen.pan({ testID: 'view' }, { dx: 80, steps: 8, ms: 120 });
  await screen.advance(4000);
  assert.match(screen.text(), /5 of 5/);
  assert.equal(seen(screen, 4), 0);
});

test('free drags roll out by the speed of the finger and stop at the end', needsKit, async () => {
  const screen = await carousel("{ dragFree: true, align: 'start' }");
  await screen.pan({ testID: 'view' }, { dx: -60, steps: 8, ms: 200 });
  await screen.advance(3000);
  // 300 points a second, slower by 0.4% each millisecond
  near(row(screen), -60 - 75, 20);
  await screen.pan({ testID: 'view' }, { dx: -290, steps: 8, ms: 60 });
  await screen.advance(4000);
  assert.equal(row(screen), -1200);
});

test('the ref goes through a hook, a context and another file; a ref that is another one stays one', needsKit, async () => {
  const use = (box: string): string => `import { createContext, useContext, useRef, type ReactNode } from 'react';
import { useCards } from './use-cards';
const Around = createContext<ReturnType<typeof useCards> | null>(null);
function Box({ children }: { children: ReactNode }) { const { emblaRef } = useContext(Around)!; return <div data-testid="view" ref={emblaRef}>{children}</div>; }
function Plain() { const emblaRef = useRef<HTMLDivElement>(null); return <><p data-testid="plain" ref={emblaRef}>plain</p><button onClick={() => { emblaRef.current!.style.opacity = '0.5'; }}>dim</button></>; }
export default function Cards() {
  const cards = useCards();
  return <Around.Provider value={cards}><Box>${box}</Box><button onClick={cards.next}>on</button><Plain /></Around.Provider>;
}`;
  const hook = "import useEmblaCarousel from 'embla-carousel-react';\nexport function useCards() { const [emblaRef, embla] = useEmblaCarousel({ align: 'start' }); return { emblaRef, next: () => embla?.scrollNext() }; }";
  const screen = await moving(use('<div data-testid="row" className="flex">{[0, 1, 2].map((i) => <div key={i} data-testid={`slide-${i}`}>{i}</div>)}</div>'), { layout: layout() }, { 'use-cards.ts': hook });
  assert.deepEqual(faults(screen), []);
  await screen.press({ role: 'button', name: 'on' });
  await screen.advance(1000);
  assert.deepEqual(['slide-0', 'slide-1'].map((id) => Number(screen.at(id, 'translateX') ?? 0)), [0, 0]);
  assert.match(JSON.stringify(screen.tree()), /"translateX":-300/);
  await screen.press({ role: 'button', name: 'dim' });
  assert.equal(screen.at('plain', 'opacity'), 0.5);
});

test('the carousel of shadcn, as its command writes it', needsKit, async () => {
  const read = (name: string): string => readFileSync(join('tests/fixtures/shadcn', name), 'utf8');
  const source = `import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from './carousel';
export default function Demo() {
  return <Carousel opts={{ align: 'start' }} className="w-full"><CarouselContent>{[0, 1, 2].map((i) => <CarouselItem key={i} data-testid={\`slide-\${i}\`}><p>card {i}</p></CarouselItem>)}</CarouselContent><CarouselPrevious /><CarouselNext /></Carousel>;
}`;
  const { files, diagnostics } = await toNative({ 'src.tsx': source, 'carousel.tsx': read('ui/carousel.tsx').replace('@/registry/new-york-v4/ui/button', './button').replace('"cn"', '"./cn"'), 'button.tsx': read('ui/button.tsx').replace('"cn"', '"./cn"'), 'cn.ts': "import { clsx, type ClassValue } from 'clsx';\nimport { twMerge } from 'tailwind-merge';\nexport const cn = (...all: ClassValue[]) => twMerge(clsx(all));" }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const screen = await render(files, { entry: 'src.tsx', layout: layout() });
  const button = (name: RegExp): NativeElement => screen.get({ role: 'button', name });
  assert.equal(button(/Previous/).states.disabled, true);
  await screen.press({ role: 'button', name: /Next/ });
  await screen.advance(1000);
  assert.match(JSON.stringify(screen.tree()), /"translateX":-300/);
  assert.notEqual(button(/Previous/).states.disabled, true);
});
