export interface PreparePhotoOptions {
  /** The longest side of the result in pixels. Smaller photos keep their size. Default: `2560`. */
  maxEdge?: number;
  /** The largest result in bytes. Quality is lowered first, then the size in pixels. Default: no limit. */
  maxBytes?: number;
  /** From 0 to 1, for JPEG and WebP. Default: `0.85`. */
  quality?: number;
  /**
   * `'auto'` (default) gives a JPEG, or a WebP or PNG if the image has transparent parts.
   * Where the browser can't write WebP, you get a JPEG or PNG instead.
   */
  type?: 'auto' | 'image/jpeg' | 'image/webp' | 'image/png';
  /** The color behind transparent parts when they become a JPEG. Default: `'#fff'`. */
  background?: string;
  /**
   * Opens HEIC photos in browsers that can't. By default, `heic-to` is loaded when it's needed.
   * Pass your own converter, or `false` to refuse these photos.
   */
  heic?: false | ((photo: Blob) => Promise<Blob | ImageBitmap>);
  /** Stops the work and rejects with the reason of the signal. */
  signal?: AbortSignal;
}

export interface PreparedPhoto {
  /** Ready to upload. Its name ends with the matching extension, like `IMG_1234.jpg`. */
  file: File;
  width: number;
  height: number;
}

export type PhotoErrorCode =
  /** The file isn't an image, or a type that isn't supported. */
  | 'not-a-photo'
  /** The image is damaged. */
  | 'broken'
  /** A HEIC photo, but it isn't allowed or the converter could not be loaded. */
  | 'heic'
  /** The photo can't be made smaller than `maxBytes`. */
  | 'too-large'
  /** The privacy settings of the browser don't allow it. */
  | 'blocked';

export class PhotoError extends Error {
  name: 'PhotoError';
  code: PhotoErrorCode;
}

/** Turns any photo into a small, upright file without its location, ready to upload. */
export function preparePhoto(photo: Blob, options?: PreparePhotoOptions): Promise<PreparedPhoto>;
