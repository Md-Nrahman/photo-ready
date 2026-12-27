import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { browsers, serve, tools } from './harness.js';

// A real HEIC photo from the makers of the format's best known decoder.
const SAMPLE = 'https://raw.githubusercontent.com/strukturag/libheif/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/examples/example.heic';

for (const name of Object.keys(browsers)) {
  describe(name, { concurrency: false }, () => {
    let server, browser, page;
    before(async () => {
      server = await serve();
      browser = await browsers[name]();
      page = await browser.newPage();
      await page.goto(server.address);
      await page.evaluate(tools);
      await page.evaluate(async () => Object.assign(globalThis, await import('/photo-ready.js')));
    });
    after(async () => {
      await browser?.close();
      server?.close();
    });

    it('turns photos upright, for all 8 camera rotations', async () => {
      const results = await page.evaluate(async () => {
        const jpeg = await makeImage(400, 300);
        const all = [];
        for (let orientation = 1; orientation <= 8; orientation++) {
          const { file, width, height } = await preparePhoto(await withExif(jpeg, orientation));
          const seen = await look(file);
          all.push(`${width}x${height} ${seen.width}x${seen.height} ${seen.colors}`);
        }
        return all;
      });
      assert.deepEqual(results, [
        '400x300 400x300 red green blue yellow',
        '400x300 400x300 green red yellow blue',
        '400x300 400x300 yellow blue green red',
        '400x300 400x300 blue yellow red green',
        '300x400 300x400 red blue green yellow',
        '300x400 300x400 blue red yellow green',
        '300x400 300x400 yellow green blue red',
        '300x400 300x400 green yellow red blue',
      ]);
    });

    it('removes the location and all other metadata', async () => {
      const result = await page.evaluate(async () => {
        const photo = await withExif(await makeImage(400, 300), 6);
        const { file } = await preparePhoto(photo);
        return [await contains(photo, 'GPS-SECRET'), await contains(file, 'GPS-SECRET'), await contains(file, 'Exif'), file.name, file.type];
      });
      assert.deepEqual(result, [true, false, false, 'IMG_1234.jpg', 'image/jpeg']);
    });

    it('makes large photos smaller and keeps small ones at their size', async () => {
      const sizes = await page.evaluate(async () => {
        const size = async (width, height, options) => {
          const result = await preparePhoto(await makeImage(width, height), options);
          return `${result.width}x${result.height} ${(await look(result.file)).colors}`;
        };
        return [await size(4000, 3000), await size(3000, 4000, { maxEdge: 1000 }), await size(200, 100), await size(3000, 2, { maxEdge: 300 }).then((text) => text.split(' ')[0])];
      });
      assert.deepEqual(sizes, ['2560x1920 red green blue yellow', '750x1000 red green blue yellow', '200x100 red green blue yellow', '300x1']);
    });

    it('stays below maxBytes', async () => {
      const results = await page.evaluate(async () => {
        const photo = await makeNoise(1200, 900);
        const all = [];
        for (const maxBytes of [700_000, 200_000, 20_000]) {
          const { file, width } = await preparePhoto(photo, { maxBytes });
          all.push([file.size <= maxBytes, file.size > maxBytes * 0.5, width === (await look(file)).width]);
        }
        const png = await preparePhoto(photo, { maxBytes: 200_000, type: 'image/png' });
        all.push([png.file.size <= 200_000, png.file.size > 100_000, png.file.type === 'image/png']);
        return all;
      });
      assert.deepEqual(results, Array(4).fill([true, true, true]));
    });

    it('keeps transparent parts, or fills them for a JPEG', async () => {
      const results = await page.evaluate(async () => {
        const image = await makeImage(200, 200, { type: 'image/png', clear: true });
        const auto = await preparePhoto(image);
        const jpeg = await preparePhoto(image, { type: 'image/jpeg' });
        const black = await preparePhoto(image, { type: 'image/jpeg', background: '#000' });
        const opaque = await preparePhoto(await makeImage(200, 200, { type: 'image/png' }));
        const all = [];
        for (const { file } of [auto, jpeg, black, opaque]) all.push(`${file.type} ${(await look(file)).colors}`);
        return all;
      });
      assert.match(results[0], /^image\/(webp|png) red green blue clear$/);
      assert.deepEqual(results.slice(1), ['image/jpeg red green blue white', 'image/jpeg red green blue black', 'image/jpeg red green blue yellow']);
    });

    it('never returns another type than the name says', async () => {
      const names = await page.evaluate(async () => {
        const image = await makeImage(50, 50);
        const { file } = await preparePhoto(new File([image], 'my.photo.png'), { type: 'image/webp' });
        const { file: unnamed } = await preparePhoto(image);
        return [file.name, file.type, unnamed.name];
      });
      assert.ok(['my.photo.webp image/webp', 'my.photo.jpg image/jpeg'].includes(`${names[0]} ${names[1]}`), names.join(' '));
      assert.equal(names[2], 'photo.jpg');
    });

    it('handles several photos at once, also after one failed', async () => {
      const results = await page.evaluate(async () => {
        const good = await makeImage(300, 200);
        const all = await Promise.allSettled([good, new Blob(['text']), good, good].map((photo) => preparePhoto(photo)));
        return all.map(({ status }) => status);
      });
      assert.deepEqual(results, ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
    });

    it('explains what is wrong', async () => {
      const codes = await page.evaluate(async () => {
        const good = await makeImage(300, 200);
        const stopped = AbortSignal.abort();
        return [
          await codeOf(preparePhoto(new File(['hello'], 'photo.jpg', { type: 'image/jpeg' }))),
          await codeOf(preparePhoto(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }))),
          await codeOf(preparePhoto(new Blob([]))),
          await codeOf(preparePhoto(good.slice(0, 30))),
          await codeOf(preparePhoto(good, { maxBytes: 100 })),
          await codeOf(preparePhoto(null)),
          await codeOf(preparePhoto(good, { type: 'image/gif' })),
          await codeOf(preparePhoto(good, { signal: stopped })).then((code) => code === stopped.reason.code || code),
        ];
      });
      assert.deepEqual(codes, ['not-a-photo', 'not-a-photo', 'not-a-photo', 'broken', 'too-large', 'TypeError', 'TypeError', true]);
    });

    it('does not load the HEIC converter for other photos', () => {
      assert.deepEqual(server.loaded.filter((url) => /heic/i.test(url)), []);
    });

    it('lets you refuse HEIC photos or bring your own converter', async () => {
      const result = await page.evaluate(async () => {
        const heic = new File(['\0\0\0\x18ftypheic\0\0\0\0mif1heic'], 'IMG_1.HEIC');
        const own = await preparePhoto(heic, { heic: () => makeImage(400, 300) });
        const bitmap = await preparePhoto(heic, { heic: async () => createImageBitmap(await makeImage(400, 300)) });
        return [
          await codeOf(preparePhoto(heic, { heic: false })),
          await codeOf(preparePhoto(heic, { heic: () => Promise.reject(new Error('no')) })),
          own.file.name, (await look(own.file)).colors, (await look(bitmap.file)).colors,
        ];
      });
      assert.deepEqual(result, ['heic', 'broken', 'IMG_1.jpg', 'red green blue yellow', 'red green blue yellow']);
    });

    it('opens a real HEIC photo', async () => {
      server.files.set('/sample.heic', Buffer.from(await (await fetch(SAMPLE)).arrayBuffer()));
      const result = await page.evaluate(async () => {
        const photo = await (await fetch('/sample.heic')).blob();
        const { file, width, height } = await preparePhoto(new File([photo], 'example.heic'));
        const seen = await look(file);
        return [file.name, file.type, width, height, seen.width, seen.height, new Set(seen.colors.split(' ')).size > 1];
      });
      assert.deepEqual(result, ['example.jpg', 'image/jpeg', 1280, 854, 1280, 854, true]);
    });
  });
}

describe('firefox with resistFingerprinting', () => {
  it('refuses to return noise', async () => {
    const server = await serve();
    const browser = await browsers.firefox({ 'privacy.resistFingerprinting': true });
    try {
      const page = await browser.newPage();
      await page.goto(server.address);
      await page.evaluate(tools);
      const code = await page.evaluate(async () => {
        const { preparePhoto } = await import('/photo-ready.js');
        return codeOf(preparePhoto(await makeImage(300, 200)));
      });
      assert.equal(code, 'blocked');
    } finally {
      await browser.close();
      server.close();
    }
  });
});

describe('webkit with the canvas limit of an iPhone', () => {
  it('never returns an empty picture for a 48 megapixel photo', async () => {
    const server = await serve();
    const browser = await browsers.webkit();
    try {
      const page = await browser.newPage();
      await page.goto(server.address);
      await page.evaluate(tools);
      const results = await page.evaluate(async () => {
        const { preparePhoto } = await import('/photo-ready.js');
        const photo = await withExif(await makeImage(8064, 6048), 6);
        // On an iPhone, drawing on a canvas above the limit does nothing, without any error.
        let ignored = 0;
        for (const name of ['drawImage', 'fillRect']) {
          const original = CanvasRenderingContext2D.prototype[name];
          CanvasRenderingContext2D.prototype[name] = function (...args) {
            if (this.canvas.width * this.canvas.height > 16_777_216) ignored++;
            else original.apply(this, args);
          };
        }
        const all = [];
        for (const options of [{}, { maxEdge: 8064 }]) {
          const { file, width, height } = await preparePhoto(photo, options);
          all.push([(await look(file)).colors, width < height, width * height <= 16_777_216, width * height > 4_000_000]);
        }
        return [...all, ignored > 0];
      });
      const good = ['blue red yellow green', true, true, true];
      assert.deepEqual(results, [good, good, true]);
    } finally {
      await browser.close();
      server.close();
    }
  });
});
