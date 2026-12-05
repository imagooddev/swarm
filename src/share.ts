// What a link to the board says when it is posted somewhere: the title, the
// sentence under it and the picture, written into the page's head, because
// the places that draw a preview read the head and run no script.
import type { SurgeAt } from "./board.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (v: number) => String(v).padStart(2, "0");
const n = (v: number) => v.toLocaleString("en-US");

export const attr = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Meta = { title: string; description: string; url: string; image: string };

export const HOME: Omit<Meta, "url" | "image"> = {
  title: "Surge board: the names flooding Solana launchpads, live",
  description: "One ticker launched many times inside an hour on Solana's launchpads, counted from every launch.",
};

/** The words for one ticker's one hour. Its count is the newest read, so the title says "so far" until the hour has ended. */
export function surgeWords(s: SurgeAt, now: number): Omit<Meta, "url" | "image"> {
  const d = new Date(s.hour * 1000);
  const end = new Date((s.hour + 3600) * 1000);
  const open = now < s.hour + 3600;
  const when = `${two(d.getUTCHours())}:00 to ${two(end.getUTCHours())}:00 UTC on ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const parts = [`${s.label} was launched ${n(s.launches)} ${s.launches === 1 ? "time" : "times"} on Solana's launchpads${open ? " so far" : ""}, ${when}.`];
  const c = s.creators;
  if (c && c.wallets === 1 && c.none === 0 && c.coins > 1) parts.push(`On pump.fun, all ${n(c.coins)} name one creator wallet.`);
  else if (c && c.coins > 1) parts.push(`On pump.fun, ${n(c.coins)} of them name ${n(c.wallets)} creator ${c.wallets === 1 ? "wallet" : "wallets"}.`);
  return { title: `${s.label}: ${n(s.launches)} launches in one hour${open ? ", so far" : ""}`, description: parts.join(" ") };
}

/** The head lines a preview is drawn from. Every value is escaped: a ticker is somebody else's words. */
export function head(m: Meta): string {
  return [
    `<title>${attr(m.title)}</title>`,
    `<meta name="description" content="${attr(m.description)}" />`,
    `<link rel="canonical" href="${attr(m.url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Surge board" />`,
    `<meta property="og:title" content="${attr(m.title)}" />`,
    `<meta property="og:description" content="${attr(m.description)}" />`,
    `<meta property="og:url" content="${attr(m.url)}" />`,
    `<meta property="og:image" content="${attr(m.image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join("\n    ");
}
