# photo-ready

Make any phone photo ready to upload. [Try it on your phone](https://md-nrahman.github.io/photo-ready/demo/).

```sh
npm install photo-ready
```

```js
import { preparePhoto } from 'photo-ready';

input.addEventListener('change', async () => {
  const { file } = await preparePhoto(input.files[0], { maxBytes: 1_000_000 });
  const form = new FormData();
  form.append('photo', file);
  await fetch('/upload', { method: 'POST', body: form });
});
```

- **Opens iPhone photos.** HEIC becomes JPEG, also in browsers that can't open HEIC.
- **Removes the location.** Phones save where a photo was taken inside the file. The result has no GPS data, camera details or other EXIF data.
- **Turns photos upright.** No more sideways pictures.
- **Makes them small enough.** Set a limit in bytes, and the result stays below it.
- **No silent failures.** Some browsers return a black picture or random noise when a photo is too large or a privacy setting is on. This package checks for both.

Everything happens in the browser. Photos aren't sent anywhere.

## Options

`preparePhoto(photo, options?)` takes a `File` or a `Blob`.

| Option | Default | What it does |
| --- | --- | --- |
| `maxEdge` | `2560` | The longest side in pixels. Smaller photos keep their size. |
| `maxBytes` | no limit | The largest result in bytes. Lowers the quality first, then the size in pixels. |
| `quality` | `0.85` | From 0 to 1, for JPEG and WebP. |
| `type` | `'auto'` | `'image/jpeg'`, `'image/webp'` or `'image/png'`. `'auto'` gives a JPEG, or a WebP or PNG if the image has transparent parts. |
| `background` | `'#fff'` | The color behind transparent parts when they become a JPEG. |
| `heic` | loads `heic-to` | Your own HEIC converter, or `false` to refuse these photos. |
| `signal` | | An `AbortSignal` to stop the work. |

It resolves to `{ file, width, height }`. The name of the file gets the matching extension, so `IMG_1234.HEIC` becomes `IMG_1234.jpg`.

## Errors

If something is wrong with the photo, it throws a `PhotoError` with a `code`:

| Code | Meaning |
| --- | --- |
| `not-a-photo` | Not a JPEG, PNG, WebP, AVIF, GIF, BMP or HEIC image, whatever its name says. |
| `broken` | The image is damaged. |
| `heic` | A HEIC photo, but `heic` is `false` or the converter could not be loaded. |
| `too-large` | The photo can't be made smaller than `maxBytes`. |
| `blocked` | The privacy settings of the browser don't allow editing photos. |

```js
try {
  const { file } = await preparePhoto(photo);
} catch (error) {
  if (error.code === 'not-a-photo') message.textContent = 'Please choose a photo.';
  else throw error;
}
```

## About HEIC

The browser opens the photo itself if it can. If not, [`heic-to`](https://github.com/hoppergee/heic-to) is loaded, and only then: about 0.8 MB to download, once. Your bundler puts it in a separate file.

Know this before you use it:

- `heic-to` is licensed under the LGPL-3.0, and takes 26 MB in `node_modules`.
- Version 1.6.7 contains a video decoder (libde265 1.0.16) with [known security problems](https://github.com/hoppergee/heic-to/issues/37). It runs as WebAssembly, inside the browser's sandbox. An update of `heic-to` will fix this without a new version of `photo-ready`.
- With a Content Security Policy, allow `'wasm-unsafe-eval'` in `script-src`, and `blob:` in `img-src` and `worker-src`.

To use something else, pass a function that takes a `Blob` and returns a `Blob` or an `ImageBitmap`:

```js
await preparePhoto(photo, { heic: (blob) => myConverter(blob) });
```

## Good to know

- It runs in browsers only, but importing it on a server is safe.
- It's tested in Chrome, Firefox and WebKit, the engine of Safari, including the canvas limit of iPhones. It hasn't been tried on a real iPhone yet, so [reports](https://github.com/Md-Nrahman/photo-ready/issues) are welcome.
- Photos are handled one at a time, even if you call it for many at once, because several large photos can crash the tab on a phone.
- Of an animated image, only the first picture is kept.
- Removing the location in the browser protects your users, but someone can still send a file to your server directly. Always check uploads there too.

## License

MIT
