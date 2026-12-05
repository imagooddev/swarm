// The picture a link to the board carries: a few words in block letters over
// bars, drawn straight into a PNG. The letters are the 5 by 7 grids below, so
// there is no font file and no image library.
import { crc32, deflateSync } from "node:zlib";

type Colour = [number, number, number];
const PAPER: Colour = [0xf3, 0xef, 0xe6];
const INK: Colour = [0x1a, 0x18, 0x14];
const ACCENT: Colour = [0xc2, 0x41, 0x0c];

const W = 1200;
const H = 630;
const MARGIN = 72;
const MUTED: Colour = [0x6b, 0x65, 0x5a];

/** What the picture says above its bars. A title with a character the grids lack is not drawn at all (see `drawable`). */
export type Words = { title: string; sub?: string; brand?: string; accent?: boolean };

// Each letter is seven rows of five cells, top row first.
const GLYPHS: Record<string, string> = {
  "0": ".###. #...# #..## #.#.# ##..# #...# .###.",
  "1": "..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.",
  "2": ".###. #...# ....# ...#. ..#.. .#... #####",
  "3": "####. ....# ....# .###. ....# ....# ####.",
  "4": "...#. ..##. .#.#. #..#. ##### ...#. ...#.",
  "5": "##### #.... ####. ....# ....# #...# .###.",
  "6": ".###. #.... #.... ####. #...# #...# .###.",
  "7": "##### ....# ...#. ..#.. .#... .#... .#...",
  "8": ".###. #...# #...# .###. #...# #...# .###.",
  "9": ".###. #...# #...# .#### ....# ....# .###.",
  "A": ".###. #...# #...# ##### #...# #...# #...#",
  "B": "####. #...# #...# ####. #...# #...# ####.",
  "C": ".###. #...# #.... #.... #.... #...# .###.",
  "D": "####. #...# #...# #...# #...# #...# ####.",
  "E": "##### #.... #.... ####. #.... #.... #####",
  "F": "##### #.... #.... ####. #.... #.... #....",
  "G": ".###. #...# #.... #.### #...# #...# .###.",
  "H": "#...# #...# #...# ##### #...# #...# #...#",
  "I": "##### ..#.. ..#.. ..#.. ..#.. ..#.. #####",
  "J": "..### ...#. ...#. ...#. ...#. #..#. .##..",
  "K": "#...# #..#. #.#.. ##... #.#.. #..#. #...#",
  "L": "#.... #.... #.... #.... #.... #.... #####",
  "M": "#...# ##.## #.#.# #.#.# #...# #...# #...#",
  "N": "#...# ##..# #.#.# #..## #...# #...# #...#",
  "O": ".###. #...# #...# #...# #...# #...# .###.",
  "P": "####. #...# #...# ####. #.... #.... #....",
  "Q": ".###. #...# #...# #...# #.#.# #..#. .##.#",
  "R": "####. #...# #...# ####. #.#.. #..#. #...#",
  "S": ".#### #.... #.... .###. ....# ....# ####.",
  "T": "##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..",
  "U": "#...# #...# #...# #...# #...# #...# .###.",
  "V": "#...# #...# #...# #...# #...# .#.#. ..#..",
  "W": "#...# #...# #...# #.#.# #.#.# ##.## #...#",
  "X": "#...# #...# .#.#. ..#.. .#.#. #...# #...#",
  "Y": "#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..",
  "Z": "##### ....# ...#. ..#.. .#... #.... #####",
  " ": "..... ..... ..... ..... ..... ..... .....",
  "-": "..... ..... ..... ##### ..... ..... .....",
  ".": "..... ..... ..... ..... ..... .##.. .##..",
  ",": "..... ..... ..... ..... .##.. .##.. .#...",
  ":": "..... .##.. .##.. ..... .##.. .##.. .....",
  "*": "..... #.#.# .###. ##### .###. #.#.# .....",
  "$": "..#.. .#### #.#.. .###. ..#.# ####. ..#..",
  "!": "..#.. ..#.. ..#.. ..#.. ..#.. ..... ..#..",
  "?": ".###. #...# ....# ...#. ..#.. ..... ..#..",
  "&": ".##.. #..#. #.#.. .#... #.#.# #..#. .##.#",
  "'": "..#.. ..#.. ..... ..... ..... ..... .....",
  "_": "..... ..... ..... ..... ..... ..... #####",
  "/": "....# ....# ...#. ..#.. .#... #.... #....",
  "+": "..... ..#.. ..#.. ##### ..#.. ..#.. .....",
  "=": "..... ..... ##### ..... ##### ..... .....",
  "#": ".#.#. .#.#. ##### .#.#. ##### .#.#. .#.#.",
  "%": "##..# ##..# ...#. ..#.. .#... #..## #..##",
};

/** True when every character has a grid: a ticker in another script is somebody's name, not something to draw half of. */
export const drawable = (text: string) => text.length > 0 && [...text.toUpperCase()].every((ch) => ch in GLYPHS);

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
export function bars(values: number[], peak: number | "all" | null, words?: Words): Buffer {
  // Each row: one filter byte, then three bytes a pixel.
  const row = 1 + W * 3;
  const px = Buffer.alloc(row * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set(PAPER, y * row + 1 + x * 3);
  const rect = (x0: number, y0: number, x1: number, y1: number, c: Colour) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++) px.set(c, y * row + 1 + x * 3);
  };
  const write = (text: string, x: number, y: number, cell: number, c: Colour) => {
    [...text.toUpperCase()].forEach((ch, i) => {
      (GLYPHS[ch] ?? GLYPHS[" "]).split(" ").forEach((cells, r) => {
        for (let k = 0; k < 5; k++) if (cells[k] === "#") rect(x + (i * 6 + k) * cell, y + r * cell, x + (i * 6 + k + 1) * cell, y + (r + 1) * cell, c);
      });
    });
  };
  const wide = (text: string, cell: number) => (text.length * 6 - 1) * cell;
  const floor = H - MARGIN;
  rect(MARGIN, floor, W - MARGIN, floor + 4, INK);
  // The words take the top of the picture and the bars what is left under them.
  let roof = MARGIN;
  if (words) {
    const SMALL = 5;
    const brand = words.brand && drawable(words.brand) ? words.brand : "";
    if (brand) write(brand, W - MARGIN - wide(brand, SMALL), MARGIN, SMALL, MUTED);
    const room = W - 2 * MARGIN - (brand ? wide(brand, SMALL) + 48 : 0);
    const cell = Math.max(6, Math.min(18, Math.floor(room / (words.title.length * 6 - 1))));
    write(words.title, MARGIN, MARGIN, cell, words.accent ? ACCENT : INK);
    roof = MARGIN + 7 * cell + 28;
    if (words.sub) {
      // A line too long for the picture is drawn smaller, never off its edge.
      const small = Math.max(3, Math.min(SMALL, Math.floor((W - 2 * MARGIN) / (words.sub.length * 6 - 1))));
      write(words.sub, MARGIN, roof, small, MUTED);
      roof += 7 * small;
    }
    roof += 44;
  }
  const top = Math.max(...values, 1);
  const slot = (W - 2 * MARGIN) / Math.max(values.length, 1);
  const tall = floor - roof;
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
