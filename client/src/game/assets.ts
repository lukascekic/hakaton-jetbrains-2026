// Pictures and fonts of the game, taken from design/ by address. Nothing here
// holds the first frame back: the game draws stand-in shapes and the system
// monospace font at once, and every arrival raises `epoch`, which makes the
// drawing code throw its prepared sprites away and build them again.
import jbUrl from '../../../design/brand/jetbrains.svg?url';
import kotlinUrl from '../../../design/brand/Kotlin_icon.svg?url';
import jumpingUrl from '../../../design/brand/kodee/kodee-jumping.svg?url';
import regularUrl from '../../../design/brand/kodee/kodee-regular.svg?url';
import monoBoldUrl from '../../../design/fonts/JetBrainsMono-Bold.woff2?url';
import monoRegularUrl from '../../../design/fonts/JetBrainsMono-Regular.woff2?url';

/**
 * The game's own name for JetBrains Mono, so that it cannot clash with a face
 * a page declares in CSS. Loaded with ligatures off: chips must show "?." and
 * "!!" as typed (design/tokens.css).
 */
export const GAME_MONO = 'KJ Mono';
export const MONO = `"${GAME_MONO}", "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace`;
export const UI = 'Inter, "Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

export type ImageName = 'jumping' | 'regular' | 'jb' | 'kotlin';

export interface Assets {
  readonly images: Record<ImageName, HTMLImageElement | null>;
  /** Goes up every time a picture or a font arrives. */
  epoch: number;
}

let shared: Assets | null = null;

function loadImage(src: string, done: (img: HTMLImageElement) => void, failed?: () => void): void {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => done(img);
  if (failed !== undefined) img.onerror = failed;
  img.src = src;
}

/**
 * The Kodee files carry a viewBox and no size. Browsers disagree on how big
 * such a picture is when drawn to a canvas, so the size is written in first.
 */
async function loadSizedSvg(url: string, done: (img: HTMLImageElement) => void): Promise<void> {
  try {
    const text = await (await fetch(url)).text();
    const sized = /<svg[^>]*\swidth=/.test(text) ? text : text.replace(/<svg\b/, '<svg width="512" height="512"');
    const blobUrl = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
    loadImage(blobUrl, done, () => loadImage(url, done));
  } catch {
    loadImage(url, done);
  }
}

/** Starts loading once per page; a second game (PLAY AGAIN) gets what is already there. */
export function loadAssets(): Assets {
  if (shared !== null) return shared;
  const assets: Assets = { images: { jumping: null, regular: null, jb: null, kotlin: null }, epoch: 0 };
  shared = assets;
  const arrived = (name: ImageName) => (img: HTMLImageElement): void => {
    assets.images[name] = img;
    assets.epoch += 1;
  };
  void loadSizedSvg(jumpingUrl, arrived('jumping'));
  void loadSizedSvg(regularUrl, arrived('regular'));
  loadImage(jbUrl, arrived('jb'));
  loadImage(kotlinUrl, arrived('kotlin'));
  if (typeof FontFace === 'function' && document.fonts !== undefined) {
    for (const [url, weight] of [[monoRegularUrl, '400'], [monoBoldUrl, '700']] as const) {
      try {
        const face = new FontFace(GAME_MONO, `url("${url}") format("woff2")`, { weight, featureSettings: '"liga" 0, "calt" 0' });
        document.fonts.add(face);
        face.load().then(() => { assets.epoch += 1; }, () => undefined);
      } catch {
        // No font: the system monospace stays.
      }
    }
  }
  return assets;
}
