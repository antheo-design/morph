import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** A canvas drawn on with a 2D context, from the author's component to the view that shows it. */

const METER = `
import { useEffect, useRef, useState } from 'react';

function paint(ctx: CanvasRenderingContext2D, width: number, height: number, part: number) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = 'rgb(0, 0, 255)';
  ctx.fillRect(0, 0, width, height / 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, height / 2, width * part, height / 2);
  ctx.clip();
  ctx.fillStyle = 'rgb(255, 0, 0)';
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function Meter({ part = 0.5 }: { part?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = 200;
    canvas.height = 80;
    setWidth(canvas.width);
    let frame = 0;
    const loop = () => {
      paint(ctx, canvas.width, canvas.height, part);
      frame = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(frame);
  }, [part]);
  return (
    <figure>
      <canvas ref={ref} role="img" aria-label="Meter" className="block" style={{ width: 100, height: 40 }} />
      <figcaption>{width} wide</figcaption>
    </figure>
  );
}
`;

test('a 2D canvas of a component shows its drawing in one view', needsKit, async () => {
  const { files, diagnostics, text } = await toNative({ 'meter.tsx': METER });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const code = text('meter.tsx');
  assert.match(code, /import \{ Canvas2D \} from '\.\/morph-native\/canvas-2d'/);
  // a Skia context is there at once, so the effect is the author's own
  assert.match(code, /useEffect\(\(\) => \{\s*const canvas = ref\.current;/);

  const screen = await render(files, { entry: 'meter.tsx', component: 'Meter', props: { part: 0.25 } });
  await screen.advance(50);
  const pictures = screen.findAll({ type: 'SkiaPictureView' });
  assert.equal(pictures.length, 1);
  // what is in it is held to the pixel in canvas-2d.test.ts
  assert.deepEqual(pictures[0]?.props.picture, { Picture: 'native' });
  assert.equal(screen.text(), '200 wide');
  assert.deepEqual(screen.log.map((line) => line.text), []);
  await screen.unmount();
});

const STICKER = `
import { useEffect, useRef } from 'react';

const STAR = new Path2D('M0 0h8v8h-8z');

function sized(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.width = width;
  canvas.height = height;
}

export function Sticker({ src }: { src: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      picture.current = image;
      const buffer = document.createElement('canvas');
      sized(buffer, image.naturalWidth, image.naturalHeight);
      const small = buffer.getContext('2d')!;
      small.drawImage(image, 0, 0);
      const data = small.getImageData(0, 0, buffer.width, buffer.height);
      const ctx = ref.current?.getContext('2d');
      ctx?.putImageData(new ImageData(data.data, data.width), 0, 0);
      ctx?.fill(STAR);
    };
    image.src = src;
  }, [src]);
  return <canvas ref={ref} width={40} height={20} />;
}
`;

test('pictures, paths and canvases that code makes for itself come from helpers, with true types', needsKit, async () => {
  const { diagnostics, text } = await toNative({ 'sticker.tsx': STICKER });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const code = text('sticker.tsx');
  assert.match(code, /new NativeImage\(\)/);
  assert.match(code, /import \{ Image as NativeImage, type ImageElement \} from '\.\/morph-native\/browser-image'/);
  assert.match(code, /const buffer = new OffscreenCanvas\(\)/);
  assert.match(code, /function sized\(canvas: CanvasLike/);
  assert.match(code, /useRef<CanvasElement>/);
  assert.match(code, /useRef<ImageElement \| null>/);
  assert.match(code, /new NativePath2D\('M0 0h8v8h-8z'\)/);
});

test('a file that also shows a picture still tells it from the ones it makes, and a canvas gives its drawing as an address', needsKit, async () => {
  const { diagnostics, text } = await toNative({ 'stamp.tsx': `
import { useRef, useState } from 'react';

function faded(img: HTMLImageElement): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.globalAlpha = 0.5;
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export function Stamp({ src }: { src: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState(src);
  const [wide, setWide] = useState(0);
  const stamp = () => {
    const img = new Image();
    img.onload = () => setUrl(faded(img));
    img.src = src;
    ref.current?.toBlob((blob) => setWide(blob?.size ?? 0));
  };
  return (
    <button onClick={stamp}>
      <canvas ref={ref} width={20} height={20} />
      <img src={url} alt="Stamp" width={40} height={40} onLoad={(event) => setWide(event.currentTarget.naturalWidth)} />
      <span>{wide}</span>
    </button>
  );
}
` });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  assert.match(text('stamp.tsx'), /function faded\(img: ImageElement\): string/);
});

test('a picture that code loads is no element, also beside one on the page that a ref holds', needsKit, async () => {
  const { diagnostics, text } = await toNative({ 'photo.tsx': `
import { useEffect, useRef, useState } from 'react';

export function Photo({ src }: { src: string }) {
  const shown = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const first = new Image();
    first.addEventListener('load', () => setReady((shown.current?.naturalWidth ?? 0) >= 0));
    first.src = src;
    const second = document.createElement('img');
    second.src = src + '?large';
  }, [src]);
  return <img ref={shown} src={src} alt="Photo" width={40} height={40} style={{ opacity: ready ? 1 : 0 }} />;
}
` });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  assert.match(text('photo.tsx'), /const second = new NativeImage\(\)/);
  assert.match(text('photo.tsx'), /first\.addEventListener\('load'/);
});

test('a canvas has the style its classes give it, whatever draws on it', needsKit, async () => {
  for (const [kind, name] of [['2d', 'Canvas2D'], ['webgl2', 'WebGLCanvas'], [null, 'CanvasView']] as const) {
    const { text } = await toNative({ 'box.tsx': `
import { useEffect, useRef } from 'react';
import './box.css';
export function Box() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ${kind ? `ref.current?.getContext('${kind}');` : ''}
  }, []);
  return <canvas ref={ref} className="field" />;
}
`, 'box.css': '.field { border-radius: 8px; width: 100% }' });
    const code = text('box.tsx');
    assert.match(code, new RegExp(`<${name} ref=\\{ref\\} style=\\{styles\\.\\w+\\}`));
    assert.match(code, /borderRadius: 8/);
  }
});
