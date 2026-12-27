const DEFAULT_MAX_EDGE = 2560;
const LOWEST_QUALITY = 0.5;
// iPhones and iPads draw nothing at all on a canvas with more pixels than this.
const MAX_CANVAS_PIXELS = 16_777_216;
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

export class PhotoError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'PhotoError';
    this.code = code;
  }
}

// Photos are handled one at a time: several large ones at once can crash the tab on a phone.
let queue = Promise.resolve();

export function preparePhoto(file, options = {}) {
  const result = queue.then(() => prepare(file, options));
  queue = result.catch(() => {});
  return result;
}

async function prepare(file, options) {
  const { maxEdge = DEFAULT_MAX_EDGE, maxBytes = Infinity, quality = 0.85, type = 'auto', background = '#fff', signal } = options;
  if (typeof file?.arrayBuffer !== 'function') throw new TypeError('preparePhoto needs a File or a Blob.');
  if (type !== 'auto' && !EXTENSIONS[type]) throw new TypeError(`type must be 'auto' or one of ${Object.keys(EXTENSIONS).join(', ')}.`);
  if (!(maxEdge >= 1)) throw new TypeError('maxEdge must be at least 1.');
  if (!(maxBytes >= 1)) throw new TypeError('maxBytes must be at least 1.');
  signal?.throwIfAborted();
  assertCanvasIsReadable();

  const format = await detectFormat(file);
  if (!format) throw new PhotoError('not-a-photo', 'This file is not a JPEG, PNG, WebP, AVIF, GIF, BMP or HEIC image.');

  const photo = await open(file, format, options.heic);
  try {
    signal?.throwIfAborted();
    const canBeTransparent = format !== 'jpeg' && format !== 'heic' && type !== 'image/jpeg';
    let scale = Math.min(1, maxEdge / Math.max(photo.width, photo.height));

    for (;;) {
      const canvas = draw(photo, scale, canBeTransparent ? null : background);
      if (canvas) {
        try {
          const blob = await encode(canvas, { type, quality, maxBytes, transparent: canBeTransparent && hasTransparency(canvas) });
          signal?.throwIfAborted();
          if (blob && blob.size <= maxBytes) {
            return { file: named(blob, file.name), width: canvas.width, height: canvas.height };
          }
          // Bytes grow with the number of pixels, so this lands just below the limit.
          scale *= blob ? Math.min(0.9, Math.sqrt(maxBytes / blob.size) * 0.95) : 0.7;
        } finally {
          free(canvas);
        }
      } else {
        scale *= 0.7;
      }
      if (Math.max(photo.width, photo.height) * scale < 16) {
        throw new PhotoError('too-large', `The photo could not be made smaller than ${maxBytes} bytes.`);
      }
    }
  } finally {
    photo.close();
  }
}

/** Looks at the first bytes, because a file name or type can say anything. */
async function detectFormat(blob) {
  const text = String.fromCharCode(...new Uint8Array(await blob.slice(0, 64).arrayBuffer()));
  if (text.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (/^GIF8[79]a/.test(text)) return 'gif';
  if (/^RIFF[^]{4}WEBP/.test(text)) return 'webp';
  if (text.startsWith('BM')) return 'bmp';
  if (text.slice(4, 8) !== 'ftyp') return null;
  // The brands of the file: the main one, 4 bytes of version, then the compatible ones.
  const end = Math.min(text.length, text.charCodeAt(2) * 256 + text.charCodeAt(3));
  const brands = [text.slice(8, 12)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(text.slice(at, at + 4));
  if (brands.some((brand) => /^avi[fs]$/.test(brand))) return 'avif';
  if (brands.some((brand) => /^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand))) return 'heic';
  return null;
}

async function open(blob, format, heic) {
  try {
    return await openNatively(blob);
  } catch (cause) {
    if (format !== 'heic') throw new PhotoError('broken', 'The browser could not open this photo.', { cause });
  }
  // Only Safari opens HEIC by itself.
  if (heic === false) throw new PhotoError('heic', 'This browser cannot open HEIC photos.');
  let convert = heic;
  if (!convert) {
    try {
      const { heicTo } = await import('heic-to/csp');
      convert = (input) => heicTo({ blob: input, type: 'bitmap' });
    } catch (cause) {
      throw new PhotoError('heic', 'The HEIC converter could not be loaded.', { cause });
    }
  }
  try {
    const converted = await convert(blob);
    if (typeof converted.arrayBuffer === 'function') return await openNatively(converted);
    return { source: converted, width: converted.width, height: converted.height, close: () => converted.close?.() };
  } catch (cause) {
    throw new PhotoError('broken', 'This HEIC photo could not be opened.', { cause });
  }
}

/** An <img> also turns the photo upright, using the rotation the camera stored. */
async function openNatively(blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  const close = () => {
    image.src = '';
    URL.revokeObjectURL(url);
  };
  try {
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close };
  } catch (error) {
    close();
    throw error;
  }
}

/** Returns null if the canvas is too large for this device. */
function draw({ source, width, height }, scale, background) {
  const size = (factor) => [Math.max(1, Math.round(width * factor)), Math.max(1, Math.round(height * factor))];
  // Halving the size step by step keeps fine lines smooth. Start at the largest step that fits.
  const steps = [scale];
  while (steps[0] * 2 < 1 && width * height * (steps[0] * 2) ** 2 <= MAX_CANVAS_PIXELS) steps.unshift(steps[0] * 2);

  let from = source;
  for (const step of steps) {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = size(step);
    const context = canvas.getContext('2d');
    if (!context || !works(context, canvas)) {
      free(canvas);
      if (from !== source) free(from);
      return null;
    }
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(from, 0, 0, canvas.width, canvas.height);
    if (from !== source) free(from);
    from = canvas;
  }
  return from;
}

/** A canvas that is too large stays empty without any error, so draw one pixel and look at it. */
function works(context, { width, height }) {
  context.fillStyle = '#fff';
  context.fillRect(width - 1, height - 1, 1, 1);
  const drawn = context.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
  context.clearRect(width - 1, height - 1, 1, 1);
  return drawn;
}

/** Some privacy settings return random pixels, which would turn every photo into noise. */
function assertCanvasIsReadable() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const context = canvas.getContext('2d');
  context.fillStyle = 'rgb(200, 100, 50)';
  context.fillRect(0, 0, 8, 8);
  const { data } = context.getImageData(0, 0, 8, 8);
  const expected = [200, 100, 50, 255];
  if (data.some((value, index) => Math.abs(value - expected[index % 4]) > 8)) {
    throw new PhotoError('blocked', 'The privacy settings of this browser do not allow editing photos.');
  }
}

function hasTransparency(canvas) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 3; index < data.length; index += 4) if (data[index] < 255) return true;
  return false;
}

async function encode(canvas, { type, quality, maxBytes, transparent }) {
  const toBlob = (wanted, at) => new Promise((done) => canvas.toBlob(done, wanted, at));
  let wanted = type === 'auto' ? (transparent ? 'image/webp' : 'image/jpeg') : type;
  let best = await toBlob(wanted, quality);
  if (best && best.type !== wanted) {
    // Safari cannot write WebP and returns a PNG instead.
    if (transparent) return best;
    wanted = 'image/jpeg';
    best = await toBlob(wanted, quality);
  }
  if (!best || best.size <= maxBytes || wanted === 'image/png') return best;

  let low = Math.min(LOWEST_QUALITY, quality);
  let high = quality;
  best = await toBlob(wanted, low);
  if (!best || best.size > maxBytes) return best;
  for (let round = 0; round < 4; round++) {
    const middle = (low + high) / 2;
    const blob = await toBlob(wanted, middle);
    if (blob && blob.size <= maxBytes) {
      best = blob;
      low = middle;
    } else {
      high = middle;
    }
  }
  return best;
}

function named(blob, name = 'photo') {
  const base = name.replace(/\.[^.]*$/, '') || 'photo';
  return new File([blob], `${base}.${EXTENSIONS[blob.type]}`, { type: blob.type });
}

/** Safari keeps the memory of a canvas for a while, unless it is made tiny. */
function free(canvas) {
  canvas.width = canvas.height = 0;
}
