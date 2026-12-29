import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement, RenderOptions } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { moving, near, type Moving } from './moving.js';

/**
 * Swiper on a phone. The phone of these tests lays nothing out, so each test says how large the row and the slides are:
 * a row is what holds slides, and is 300 by 200.
 */

const HEAD = `import { useRef, useState } from 'react';
import { Swiper, SwiperSlide, useSwiper, useSwiperSlide } from 'swiper/react';
import type { Swiper as SwiperClass } from 'swiper';
import { Autoplay, Controller, EffectCards, EffectCoverflow, EffectCreative, EffectCube, EffectFade, EffectFlip, FreeMode, Navigation, Pagination, Parallax, Scrollbar, Thumbs } from 'swiper/modules';
import 'swiper/css';
import 'swiper/css/bundle';
const NAMES = ['one', 'two', 'three', 'four', 'five'];
`;

const all = (elements: readonly (NativeElement | string)[]): NativeElement[] => elements.flatMap((e) => (typeof e === 'string' ? [] : [e, ...all(e.children)]));
const isSlide = (view: NativeElement): boolean => /^slide-/.test(String(view.props['testID'] ?? ''));

interface Room {
  room?: number;
  tall?: number;
  /** the length of a slide that has its own */
  own?: (index: number) => number;
}

const layout = ({ room = 300, tall = 200, own }: Room = {}): NonNullable<RenderOptions['layout']> => (view) => {
  const id = String(view.props['testID'] ?? '');
  if (id.startsWith('slide-')) {
    const width = (view.style as { width?: unknown }).width;
    return { width: typeof width === 'number' ? width : (own?.(Number(id.slice(6))) ?? room), height: tall };
  }
  return { width: room, height: tall };
};

const swiper = (markup: string, props: Record<string, unknown> = {}, room: Room = {}, more = ''): Promise<Moving> =>
  moving(`${HEAD}${more}
export default function Cards({ tell = () => {}, ...given }: { tell?: (...said: unknown[]) => void; [name: string]: any }) {
  return ${markup};
}`, { props, layout: layout(room) });

const slides = (screen: Moving): NativeElement[] => all(screen.tree()).filter(isSlide);
/** Where a slide is seen, by its own steps and those of the row around it. */
const seen = (screen: Moving, index: number): number => {
  const row = all(screen.tree()).find((e) => e.children.some((c) => typeof c !== 'string' && isSlide(c)));
  const [slide] = slides(screen).filter((e) => e.props['testID'] === `slide-${index}`);
  const along = (e: NativeElement | undefined): number => ((e?.style['transform'] as Record<string, unknown>[] | undefined) ?? []).slice(0, 1).reduce((sum, step) => sum + (Number(step['translateX']) || 0), 0);
  return along(row) + along(slide);
};
const faults = (screen: Moving): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
const SLIDES = '{NAMES.map((name, i) => <SwiperSlide key={name} data-testid={`slide-${i}`}><p>{name}</p></SwiperSlide>)}';

test('a finger turns the slides: a swipe goes on by one, a short slow pull comes back, and the ends give way', needsKit, async () => {
  const said: unknown[] = [];
  const screen = await swiper(`<Swiper data-testid="deck" spaceBetween={20} onSlideChange={(s) => tell(s.activeIndex, s.isEnd)} onReachEnd={() => tell('end')}>${SLIDES}</Swiper>`, { tell: (...one: unknown[]) => said.push(one) });
  assert.deepEqual(faults(screen), []);
  assert.deepEqual(slides(screen).map((s) => [s.style['width'], s.style['marginEnd']]), [[300, 20], [300, 20], [300, 20], [300, 20], [300, 0]]);
  await screen.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await screen.advance(400);
  assert.equal(seen(screen, 0), -320);
  assert.deepEqual(said, [[1, false]]);
  // slow, and less than half of the way
  await screen.pan({ testID: 'deck' }, { dx: -100, steps: 10, ms: 600 });
  await screen.advance(400);
  assert.equal(seen(screen, 0), -320);
  // back, and past the first: what a finger pulls there gives way less and less
  await screen.pan({ testID: 'deck' }, { dx: 80, steps: 8, ms: 120 });
  await screen.advance(400);
  assert.equal(seen(screen, 0), 0);
  await screen.pan({ testID: 'deck' }, { dx: 100, steps: 10, ms: 200 });
  near(seen(screen, 0), 100 ** 0.85, 4);
  await screen.advance(400);
  assert.equal(seen(screen, 0), 0);
});

test('the arrows, the dots and the instance turn them too, and are drawn as Swiper\'s style and the author\'s say', needsKit, async () => {
  const screen = await swiper(`<Swiper data-testid="deck" modules={[Navigation, Pagination]} navigation pagination={{ clickable: true }} style={{ '--swiper-theme-color': '#ff0000', '--swiper-pagination-bullet-size': '10px' } as React.CSSProperties} className="[&_.swiper-pagination-bullet-active]:!w-6">${SLIDES}</Swiper>`);
  assert.deepEqual(faults(screen), []);
  const dots = (): NativeElement[] => screen.findAll(/^Go to slide/);
  assert.equal(dots().length, 5);
  const look = (): unknown[] => dots().map((d) => [d.style['width'], d.style['backgroundColor'], d.style['opacity'] ?? 1]);
  assert.deepEqual(look().slice(0, 2), [[24, '#ff0000', 1], [10, '#000000', 0.2]]);
  // there is nothing before the first
  assert.equal(screen.get('Previous slide').states.disabled, true);
  await screen.press('Next slide');
  await screen.advance(400);
  assert.equal(seen(screen, 0), -300);
  assert.deepEqual(look().slice(0, 2), [[10, '#000000', 0.2], [24, '#ff0000', 1]]);
  assert.notEqual(screen.get('Previous slide').states.disabled, true);
  await screen.press('Go to slide 5');
  await screen.advance(400);
  assert.equal(seen(screen, 0), -1200);
  assert.equal(screen.get('Next slide').states.disabled, true);
});

test('controls anywhere on the page: by a class, a ref, or a state that holds the element', needsKit, async () => {
  const byClass = await swiper(`<div>
    <Swiper modules={[Navigation, Pagination]} navigation={{ prevEl: '.go-back', nextEl: '.go-on' }} pagination={{ el: '.dots', clickable: true }}>${SLIDES}</Swiper>
    <button className="go-back disabled:opacity-0" onClick={() => tell('back')}>back</button><button className="text-red-500 go-on">on</button><div className="dots" />
  </div>`);
  assert.deepEqual(faults(byClass), []);
  assert.equal(byClass.get({ role: 'button', name: 'back' }).style['opacity'], 0);
  await byClass.press({ role: 'button', name: 'on' });
  await byClass.advance(400);
  assert.equal(seen(byClass, 0), -300);
  assert.equal(byClass.findAll(/^Go to slide/).length, 5);
  assert.notEqual(byClass.get({ role: 'button', name: 'back' }).style['opacity'], 0);

  const byRef = await moving(`${HEAD}
export default function Cards() {
  const prev = useRef<HTMLButtonElement>(null);
  const [next, setNext] = useState<HTMLButtonElement | null>(null);
  return <div>
    <Swiper modules={[Navigation]} navigation={{ nextEl: next }} onBeforeInit={(swiper) => { if (typeof swiper.params.navigation === 'object') swiper.params.navigation.prevEl = prev.current; }}>${SLIDES}</Swiper>
    <button ref={prev}>back</button><button ref={setNext}>on</button>
  </div>;
}`, { layout: layout() });
  assert.deepEqual(faults(byRef), []);
  await byRef.press({ role: 'button', name: 'on' });
  await byRef.advance(400);
  await byRef.press({ role: 'button', name: 'on' });
  await byRef.advance(400);
  assert.equal(seen(byRef, 0), -600);
  await byRef.press({ role: 'button', name: 'back' });
  await byRef.advance(400);
  assert.equal(seen(byRef, 0), -300);
});

test('a loop goes on past the last slide, and autoplay turns it until a finger comes', needsKit, async () => {
  const said: unknown[] = [];
  const screen = await swiper(`<Swiper data-testid="deck" modules={[Autoplay]} loop autoplay={{ delay: 1000 }} speed={200} onSlideChange={(s) => tell(s.realIndex)} onAutoplayStop={() => tell('stop')}>${SLIDES}</Swiper>`, { tell: (one: unknown) => said.push(one) });
  assert.deepEqual(faults(screen), []);
  // the last stands before the first
  const stands = (i: number): number => i * 300 + seen(screen, i);
  assert.equal(stands(4), -300);
  for (let i = 0; i < 6; i++) await screen.advance(1250);
  assert.deepEqual(said, [1, 2, 3, 4, 0, 1]);
  assert.deepEqual([stands(0), stands(1), stands(2)], [-300, 0, 300]);
  await screen.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await screen.advance(3000);
  assert.deepEqual(said.slice(6), [2, 'stop']);
});

test('slides of their own width, in the middle, grouped, and as the width of the screen says', needsKit, async () => {
  const own = await swiper(`<Swiper data-testid="deck" slidesPerView="auto" centeredSlides spaceBetween={10} initialSlide={1}>{NAMES.map((name, i) => <SwiperSlide key={name} data-testid={\`slide-\${i}\`} style={{ width: 'auto' }}><p>{name}</p></SwiperSlide>)}</Swiper>`, {}, { own: (i) => 100 + i * 20 });
  assert.deepEqual(faults(own), []);
  // the second is 120 wide and begins at 110: its middle is that of the row
  assert.equal(seen(own, 0), 150 - 60 - 110);
  const wide = await swiper(`<Swiper data-testid="deck" slidesPerView={1} breakpoints={{ 380: { slidesPerView: 2, slidesPerGroup: 2, spaceBetween: 20 }, 800: { slidesPerView: 4 } }} onSlideChange={(s) => tell(s.activeIndex)}>${SLIDES}</Swiper>`);
  assert.equal(slides(wide)[0]?.style['width'], 140);
  await wide.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await wide.advance(400);
  assert.equal(seen(wide, 0), -320);
  await wide.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await wide.advance(400);
  // the last one stands at the end and leaves no gap
  assert.equal(seen(wide, 0), -(5 * 160 - 20 - 300));
});

test('a slide says what it is: in a function, a hook, and by the classes styles hang on', needsKit, async () => {
  const screen = await swiper(`<Swiper data-testid="deck">
    <style>{\`.swiper-slide { opacity: 0.4 } .swiper-slide-active { opacity: 1 } .swiper-slide-active .word { color: #ff0000 }\`}</style>
    {NAMES.map((name, i) => <SwiperSlide key={name} data-testid={\`slide-\${i}\`}>{({ isActive }) => <p className="word">{isActive ? name.toUpperCase() : name}</p>}</SwiperSlide>)}
  </Swiper>`);
  assert.deepEqual(faults(screen), []);
  assert.deepEqual(slides(screen).map((s) => s.style['opacity'] ?? 1).slice(0, 2), [1, 0.4]);
  assert.equal(screen.get('ONE').style['color'], '#ff0000');
  assert.notEqual(screen.get('two').style['color'], '#ff0000');
  await screen.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await screen.advance(400);
  assert.deepEqual(slides(screen).map((s) => s.style['opacity'] ?? 1).slice(0, 2), [0.4, 1]);
  assert.equal(screen.get('TWO').style['color'], '#ff0000');
});

const steps = (screen: Moving, index: number): Record<string, unknown>[] => (slides(screen).filter((e) => e.props['testID'] === `slide-${index}`)[0]?.style['transform'] ?? []) as Record<string, unknown>[];
const turn = (screen: Moving, index: number, axis: string): number => steps(screen, index).filter((s) => axis in s && !/^-?90deg$/.test(String(s[axis]))).reduce((sum, s) => sum + Number.parseFloat(String(s[axis])), 0);

test('coverflow turns each slide by how far it is from the middle, and lays a shade on it', needsKit, async () => {
  const screen = await swiper(`<Swiper data-testid="deck" modules={[EffectCoverflow]} effect="coverflow" slidesPerView="auto" centeredSlides coverflowEffect={{ rotate: 40, stretch: 10, depth: 200, scale: 0.8, modifier: 1, slideShadows: true }}>{NAMES.map((name, i) => <SwiperSlide key={name} data-testid={\`slide-\${i}\`} style={{ width: 100 }}><p>{name}</p></SwiperSlide>)}</Swiper>`, {}, { own: () => 100 });
  assert.deepEqual(faults(screen), []);
  assert.deepEqual([0, 1, 2].map((i) => Math.round(turn(screen, i, 'rotateY'))), [0, -40, -80]);
  assert.equal(steps(screen, 1).find((s) => 'scale' in s)?.['scale'], 0.8);
  // 200 points away from the eye: a step along x of a box that is turned aside
  assert.ok(steps(screen, 1).some((s) => s['translateX'] === 200));
  await screen.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await screen.advance(400);
  assert.deepEqual([0, 1, 2].map((i) => Math.round(turn(screen, i, 'rotateY'))), [40, 0, -40]);
});

test('the slides of the other effects lie on each other, and only the one in front takes touches', needsKit, async () => {
  const at = async (effect: string, options = ''): Promise<Moving> => {
    const screen = await swiper(`<Swiper data-testid="deck" modules={[EffectCards, EffectCreative, EffectCube, EffectFade, EffectFlip]} effect="${effect}" ${options}>${SLIDES}</Swiper>`);
    assert.deepEqual(faults(screen), [], effect);
    assert.deepEqual(slides(screen).map((s) => s.style['pointerEvents']).slice(0, 2), ['auto', 'none'], effect);
    return screen;
  };
  const fade = await at('fade', 'fadeEffect={{ crossFade: true }}');
  assert.deepEqual([0, 1].map((i) => [steps(fade, i)[0]?.['translateX'] ?? 0, slides(fade)[i]?.style['opacity']]), [[0, 1], [-300, 0]]);
  await fade.pan({ testID: 'deck' }, { dx: -150, steps: 10, ms: 600 });
  near(slides(fade)[1]?.style['opacity'], 0.5, 0.05);
  await fade.advance(400);
  assert.deepEqual([0, 1].map((i) => slides(fade)[i]?.style['opacity']), [0, 1]);
  const flip = await at('flip');
  assert.equal(Math.abs(turn(flip, 1, 'rotateY')), 180);
  const cube = await at('cube');
  assert.ok(steps(cube, 1).filter((s) => s['rotateY'] === '90deg').length > 1);
  const cards = await at('cards');
  assert.ok(turn(cards, 1, 'rotateZ') > 0);
  const creative = await at('creative', "creativeEffect={{ prev: { translate: ['-120%', 0, -500], opacity: 0 }, next: { translate: ['50%', 10, 0], rotate: [0, 0, 30], scale: 0.5 } }}");
  assert.ok(steps(creative, 1).some((s) => s['translateX'] === 150) && steps(creative, 1).some((s) => s['translateY'] === 10));
  assert.equal(steps(creative, 1).find((s) => 'scale' in s)?.['scale'], 0.5);
});

test('free mode glides on by the speed of the finger and stops at the end', needsKit, async () => {
  const screen = await swiper(`<Swiper data-testid="deck" modules={[FreeMode]} freeMode slidesPerView={2}>${SLIDES}</Swiper>`);
  assert.deepEqual(faults(screen), []);
  await screen.pan({ testID: 'deck' }, { dx: -40, steps: 8, ms: 200 });
  await screen.advance(1500);
  // 200 points a second, of which half is still to come
  near(seen(screen, 0), -140, 15);
  await screen.pan({ testID: 'deck' }, { dx: -200, steps: 8, ms: 100 });
  await screen.advance(2500);
  assert.equal(seen(screen, 0), -(5 * 150 - 300));
});

test('two Swipers: small pictures that follow, and one that controls the other', needsKit, async () => {
  const screen = await moving(`${HEAD}
export default function Gallery() {
  const [thumbs, setThumbs] = useState<SwiperClass | null>(null);
  return <div>
    <Swiper data-testid="deck" modules={[Thumbs]} thumbs={{ swiper: thumbs && !thumbs.destroyed ? thumbs : null }}>${SLIDES}</Swiper>
    <Swiper modules={[Thumbs]} onSwiper={setThumbs} slidesPerView={3} className="[&_.swiper-slide-thumb-active]:opacity-50">{NAMES.map((name, i) => <SwiperSlide key={name} data-testid={\`thumb-\${i}\`}><p>small {name}</p></SwiperSlide>)}</Swiper>
  </div>;
}`, { layout: layout() });
  assert.deepEqual(faults(screen), []);
  const small = (i: number): unknown => screen.get({ testID: `thumb-${i}` }).style['opacity'];
  assert.deepEqual([small(0), small(3)], [0.5, undefined]);
  await screen.press({ testID: 'thumb-3' });
  await screen.advance(400);
  assert.equal(seen(screen, 0), -900);
  assert.deepEqual([small(0), small(3)], [undefined, 0.5]);
});

test('numbers, a bar that fills, a scroll bar and what moves with the slides', needsKit, async () => {
  const fraction = await swiper(`<Swiper data-testid="deck" modules={[Pagination, Scrollbar, Parallax]} parallax scrollbar pagination={{ type: 'fraction' }}>{NAMES.map((name, i) => <SwiperSlide key={name} data-testid={\`slide-\${i}\`}><div data-testid={\`word-\${i}\`} data-swiper-parallax="-100"><p>{name}</p></div></SwiperSlide>)}</Swiper>`);
  assert.deepEqual(faults(fraction), []);
  assert.match(fraction.text(), /1 \/ 5/);
  assert.equal(fraction.at('word-1', 'translateX'), 100);
  await fraction.pan({ testID: 'deck' }, { dx: -80, steps: 8, ms: 120 });
  await fraction.advance(400);
  assert.match(fraction.text(), /2 \/ 5/);
  assert.equal(Number(fraction.at('word-1', 'translateX')) + 0, 0);
  const numbered = await swiper(`<Swiper modules={[Pagination]} pagination={{ clickable: true, renderBullet: (index, className) => '<span class="' + className + ' big">' + (index + 1) + '</span>' }}>${SLIDES}</Swiper>`);
  assert.deepEqual(faults(numbered), []);
  assert.match(numbered.text(), /1\s*2\s*3\s*4\s*5/);
});

test('what stands in a Swiper besides slides, its instance, and an option a phone has nothing for', needsKit, async () => {
  const screen = await swiper(`<Swiper data-testid="deck" modules={[Navigation]} zoom hashNavigation><h2 slot="container-start">Title</h2>${SLIDES}<Skip /></Swiper>`, {}, {}, `
function Skip() { const swiper = useSwiper(); return <button onClick={() => swiper.slideTo(3, 0)}>skip</button>; }`);
  await screen.press({ role: 'button', name: 'skip' });
  assert.equal(seen(screen, 0), -900);
  assert.match(screen.text(), /^Title/);
  assert.deepEqual(faults(screen).map((f) => /`(\w+)` of <Swiper>/.exec(f)?.[1]), ['zoom', 'hashNavigation']);
});
