// QR for joinUrl. The encoder is Project Nayuki's library (MIT), copied into
// vendor/ unchanged except for `export` on its three namespaces. Error
// correction is at least M; the quiet zone is 4 modules of white.
import { qrcodegen } from './vendor/qrcodegen';

export const QUIET = 4;
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface QrMatrix {
  size: number;
  dark(x: number, y: number): boolean;
}

export function encode(text: string): QrMatrix {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
  return { size: qr.size, dark: (x, y) => qr.getModule(x, y) };
}

/** One path of unit squares, offset by the quiet zone. */
export function modulesPath(m: QrMatrix): string {
  const parts: string[] = [];
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      if (m.dark(x, y)) parts.push(`M${x + QUIET} ${y + QUIET}h1v1h-1z`);
    }
  }
  return parts.join('');
}

type SvgDoc = Pick<Document, 'createElementNS'>;

/** A white square with black modules; built with DOM calls, never markup (I8). */
export function qrSvg(doc: SvgDoc, text: string): SVGSVGElement {
  const m = encode(text);
  const full = m.size + 2 * QUIET;
  const svg = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  svg.setAttribute('viewBox', `0 0 ${full} ${full}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code to join the game');
  const bg = doc.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', String(full));
  bg.setAttribute('height', String(full));
  bg.setAttribute('fill', '#fff');
  const dots = doc.createElementNS(SVG_NS, 'path');
  dots.setAttribute('d', modulesPath(m));
  dots.setAttribute('fill', '#000');
  svg.append(bg, dots);
  return svg;
}
