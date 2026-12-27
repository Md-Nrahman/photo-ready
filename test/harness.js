import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';

const root = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');

export async function serve(headers = {}) {
  const { outputFiles } = await build({
    stdin: { contents: `export * from './index.js';`, resolveDir: root },
    outdir: '/', bundle: true, splitting: true, format: 'esm', write: false, entryNames: 'photo-ready',
  });
  const files = new Map(outputFiles.map(({ path, contents }) => [path.replace(/^.*[\\/]/, '/'), contents]));
  const loaded = [];
  const server = createServer(({ url }, response) => {
    loaded.push(url);
    const file = files.get(url);
    if (file) response.writeHead(200, { ...headers, 'content-type': 'text/javascript' }).end(file);
    else response.writeHead(200, { ...headers, 'content-type': 'text/html' }).end('<!doctype html><title>test</title>');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { address: `http://127.0.0.1:${server.address().port}/`, loaded, files, close: () => server.close() };
}

const chrome = process.env.CHROME_CHANNEL ?? 'chrome';
export const browsers = {
  chrome: () => chromium.launch({ channel: chrome }),
  firefox: (firefoxUserPrefs) => firefox.launch({ firefoxUserPrefs }),
  webkit: () => webkit.launch(),
};

/** Runs in the page: small tools to make and look at photos. */
export function tools() {
  const COLORS = { red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0] };

  /** Red and green on top, blue and yellow below. */
  globalThis.makeImage = async (width, height, { type = 'image/jpeg', clear = false } = {}) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    Object.keys(COLORS).forEach((color, index) => {
      context.fillStyle = color;
      if (!(clear && color === 'yellow')) {
        context.fillRect((index % 2) * (width / 2), Math.floor(index / 2) * (height / 2), width / 2, height / 2);
      }
    });
    return new Promise((done) => canvas.toBlob(done, type, 0.95));
  };

  globalThis.makeNoise = async (width, height, type = 'image/jpeg') => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    const image = context.createImageData(width, height);
    let seed = 1;
    for (let index = 0; index < image.data.length; index++) {
      seed = (seed * 16807) % 2147483647;
      image.data[index] = index % 4 === 3 ? 255 : seed & 255;
    }
    context.putImageData(image, 0, 0);
    return new Promise((done) => canvas.toBlob(done, type, 0.95));
  };

  /** Adds what a phone adds: the rotation, and a GPS block with the location. */
  globalThis.withExif = async (jpeg, orientation) => {
    const tiff = new DataView(new ArrayBuffer(26 + 12 + 6 + 30));
    const ascii = (at, text) => [...text].forEach((letter, index) => tiff.setUint8(at + index, letter.charCodeAt(0)));
    ascii(0, 'MM\0*');
    tiff.setUint32(4, 8);
    tiff.setUint16(8, 2);
    tiff.setUint16(10, 0x0112); tiff.setUint16(12, 3); tiff.setUint32(14, 1); tiff.setUint16(18, orientation);
    tiff.setUint16(22, 0x8825); tiff.setUint16(24, 4); tiff.setUint32(26, 1); tiff.setUint32(30, 38);
    tiff.setUint16(38, 1);
    tiff.setUint16(40, 1); tiff.setUint16(42, 2); tiff.setUint32(44, 2); ascii(48, 'N\0');
    ascii(56, 'GPS-SECRET');
    const head = new Uint8Array(10);
    head.set([0xff, 0xe1, 0, tiff.byteLength + 8, 0x45, 0x78, 0x69, 0x66, 0, 0]);
    return new File([jpeg.slice(0, 2), head, tiff, jpeg.slice(2)], 'IMG_1234.JPG', { type: 'image/jpeg' });
  };

  globalThis.look = async (blob) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    URL.revokeObjectURL(url);
    const at = (x, y) => {
      const [r, g, b, a] = context.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data;
      if (a < 128) return 'clear';
      const all = { ...COLORS, white: [255, 255, 255], black: [0, 0, 0] };
      const far = (color) => Math.hypot(...all[color].map((value, index) => value - [r, g, b][index]));
      return Object.keys(all).sort((one, other) => far(one) - far(other))[0];
    };
    return { width: canvas.width, height: canvas.height, colors: [at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)].join(' ') };
  };

  globalThis.contains = async (blob, text) => new TextDecoder('latin1').decode(await blob.arrayBuffer()).includes(text);
  globalThis.codeOf = (promise) => promise.then(() => 'no error', (error) => error.code ?? error.name);
}
