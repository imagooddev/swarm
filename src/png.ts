// The picture a link to the board carries: bars, drawn straight into a PNG.
// No text is drawn, so no font is needed and nothing in the picture can go
// out of date: the words travel beside it, in the page's title.
import { crc32, deflateSync } from "node:zlib";

type Colour = [number, number, number];
const PAPER: Colour = [0xf3, 0xef, 0xe6];
const INK: Colour = [0x1a, 0x18, 0x14];
const ACCENT: Colour = [0xc2, 0x41, 0x0c];

const W = 1200;
const H = 630;
const MARGIN = 72;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
}

/**
 * One bar a value, oldest first, on the board's paper; the bar at `peak`, or
 * every bar, in the board's orange. A value above zero always shows, however small beside
 * the tallest.
 */
export function bars(values: number[], peak: number | "all" | null): Buffer {
  // Each row: one filter byte, then three bytes a pixel.
  const row = 1 + W * 3;
  const px = Buffer.alloc(row * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set(PAPER, y * row + 1 + x * 3);
  const rect = (x0: number, y0: number, x1: number, y1: number, c: Colour) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++) px.set(c, y * row + 1 + x * 3);
  };
  const floor = H - MARGIN;
  rect(MARGIN, floor, W - MARGIN, floor + 4, INK);
  const top = Math.max(...values, 1);
  const slot = (W - 2 * MARGIN) / Math.max(values.length, 1);
  const tall = floor - MARGIN;
  values.forEach((v, i) => {
    if (v <= 0) return;
    const h = Math.max(8, (v / top) * tall);
    const x = MARGIN + i * slot;
    rect(x + slot * 0.14, floor - h, x + Math.max(slot * 0.86, slot * 0.14 + 2), floor, peak === "all" || i === peak ? ACCENT : INK);
  });
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, 2, 0, 0, 0], 8); // 8 bits a channel, RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(px, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
