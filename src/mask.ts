// The board prints whatever people named their coins, and some name them
// with slurs. Those are shown with their vowels starred: the name stays
// recognisable to someone looking for the coin and is not repeated in full.
// This is a short list of the common ones, not a filter that catches all.

const SLURS = [/n(?:[i1!]+gg+|ee+g+)(?:[ae]r?|y|ie|let|uh)?s?/gi, /\bn[i1]ga+s?\b/gi, /f[a@]gg?[o0i]ts?/gi, /\bf[a@]gs?\b/gi, /k[i1]kes?/gi, /ch[i1]nks?/gi, /tr[a@]nn(?:y|ies?)/gi, /r[e3]t[a@]rd/gi];

export function mask(text: string): string;
export function mask(text: string | null): string | null;
export function mask(text: string | null): string | null {
  if (!text) return text;
  let out = plain(text);
  for (const slur of SLURS) out = out.replace(slur, (m) => m.replace(/[aeiou@013!]/gi, "*"));
  return out;
}

// CoinGecko sends names written for a web page ("L&amp;C"), and a ticker is
// upper-cased before it gets here ("L&AMP;C"). The page sets every name as
// text, never as markup, so the plain character is what it should be given.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'" };
function plain(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m);
}
