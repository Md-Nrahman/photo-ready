import { preparePhoto, PhotoError, type PreparedPhoto } from '../index.js';

const photo = new File([], 'a.heic');
const result: PreparedPhoto = await preparePhoto(photo, {
  maxEdge: 1000, maxBytes: 1, quality: 0.5, type: 'auto', background: 'red', signal: new AbortController().signal,
  heic: async (blob) => createImageBitmap(blob),
});
const file: File = result.file;
await preparePhoto(file, { heic: false });

// @ts-expect-error
await preparePhoto('address');
// @ts-expect-error
await preparePhoto(photo, { type: 'image/gif' });

try {
  await preparePhoto(photo);
} catch (error) {
  if (error instanceof PhotoError && error.code === 'heic') console.log(error.message);
}
