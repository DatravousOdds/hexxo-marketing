import { readFile } from "node:fs/promises";
import satori from "satori";
import sharp from "sharp";
import { z } from "zod";
import { BUSINESS } from "@hexxo/shared";

/**
 * Makes an Instagram post's picture from a few words. Claude picks the layout and
 * theme and writes the words; the design itself is fixed here, so every picture is
 * on-brand and no text can run off the edge.
 * No browser: satori lays the design out as a drawing, sharp turns that into a JPEG
 * (the only picture type Instagram takes).
 */

export const LAYOUTS = ["statement", "centered", "tip"] as const;
export const THEMES = ["red", "black", "white"] as const;

// The fonts can't draw emoji, so one would show as an empty box.
const words = (max: number) =>
  z.string().trim().min(1).max(max).refine((s) => !/\p{Extended_Pictographic}/u.test(s), "No emoji: the picture can't show them");

export const PictureSchema = z.object({
  layout: z.enum(LAYOUTS),
  theme: z.enum(THEMES),
  headline: words(60),
  subline: words(110).optional(),
  label: words(24).optional(),          // small tag above, like "SELLER TIP"
  points: z.array(words(60)).max(3).default([]), // the tip layout's list
}).refine((p) => p.layout !== "tip" || p.points.length > 0, { message: "A tip needs at least one point", path: ["points"] });
export type Picture = z.input<typeof PictureSchema>;

// Instagram's tallest allowed shape (4:5), so the post fills the most screen.
export const WIDTH = 1080;
export const HEIGHT = 1350;
const PAD = 96;
const INNER = WIDTH - 2 * PAD;

// Hexxo's brand colors (Notion: Brand Guidelines).
// shortcut: colors and logo are Hexxo's, not read from business.json; move them there when a second business uses the team.
const THEME = {
  red: { bg: "#F30C1E", text: "#FFFFFF", accent: "#070707", logo: "white" },
  black: { bg: "#070707", text: "#FFFFFF", accent: "#F30C1E", logo: "red" },
  white: { bg: "#FFFFFF", text: "#070707", accent: "#F30C1E", logo: "red" },
} as const;
type Theme = (typeof THEME)[keyof typeof THEME];

type Node = Parameters<typeof satori>[0];
type Style = Record<string, string | number>;
const el = (type: "div" | "img", style: Style, children: Node | Node[] = null, attrs: Record<string, unknown> = {}): Node =>
  ({ type, key: null, props: { style, children: Array.isArray(children) ? children.filter(Boolean) : children, ...attrs } });

type Assets = { fonts: Parameters<typeof satori>[1]["fonts"]; logo: Record<Theme["logo"], string>; logoRatio: number };
let assets: Promise<Assets> | undefined;
/** Read once, on the first picture, then kept: fonts and logo never change while the server runs. */
function loadAssets(): Promise<Assets> {
  return (assets ??= (async () => {
    const file = (name: string) => readFile(new URL(`../assets/${name}`, import.meta.url));
    const [bold, regular, red, white] = await Promise.all([
      file("fonts/SpaceGrotesk-Bold.ttf"), file("fonts/Inter-Regular.ttf"), file("logo.png"), file("logo-white.png"),
    ]);
    const { width = 1, height = 1 } = await sharp(red).metadata();
    const uri = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;
    return {
      fonts: [
        { name: "Space Grotesk", data: bold, weight: 700, style: "normal" },
        { name: "Inter", data: regular, weight: 400, style: "normal" },
      ],
      logo: { red: uri(red), white: uri(white) },
      logoRatio: width / height,
    };
  })());
}

/**
 * As big as `max`, smaller for long headlines, and small enough that the longest
 * word fits on one line. 0.9em is about Space Grotesk Bold's widest capitals (M, W).
 */
export function headlineSize(text: string, max: number, width = INNER): number {
  const longest = Math.max(...text.split(/\s+/).map((w) => w.length));
  const byLength = text.length <= 24 ? max : text.length <= 40 ? max * 0.8 : max * 0.64;
  return Math.floor(Math.min(byLength, width / (longest * 0.9)));
}

const logo = (a: Assets, t: Theme, height: number) =>
  el("img", { width: Math.round(height * a.logoRatio), height }, null, { src: a.logo[t.logo] });

const label = (text: string, t: Theme) =>
  el("div", {
    display: "flex", backgroundColor: t.accent, color: t.accent === "#070707" ? "#FFFFFF" : t.text,
    fontFamily: "Space Grotesk", fontSize: 30, letterSpacing: "0.08em", padding: "12px 24px", borderRadius: 999,
  }, text.toUpperCase());

const headline = (text: string, t: Theme, size: number, align: "left" | "center") =>
  el("div", {
    display: "flex", fontFamily: "Space Grotesk", fontSize: size, lineHeight: 1.05, letterSpacing: "-0.02em",
    color: t.text, textAlign: align, justifyContent: align === "center" ? "center" : "flex-start",
  }, text);

const subline = (text: string, t: Theme, align: "left" | "center") =>
  el("div", { display: "flex", fontSize: 42, lineHeight: 1.4, marginTop: 40, color: t.text, opacity: 0.85, textAlign: align }, text);

const site = (t: Theme) =>
  el("div", { display: "flex", fontFamily: "Space Grotesk", fontSize: 34, color: t.text }, new URL(BUSINESS.website).host);

const page = (t: Theme, children: Node[], align: "flex-start" | "center" = "flex-start") =>
  el("div", {
    // border-box: the padding sits inside 1080×1350, or the bottom row falls off the picture.
    // break-word: a word too long for its line wraps instead of running off the edge.
    display: "flex", flexDirection: "column", alignItems: align, width: WIDTH, height: HEIGHT, padding: PAD,
    boxSizing: "border-box", wordBreak: "break-word", backgroundColor: t.bg, color: t.text, fontFamily: "Inter",
  }, children);

/** Logo top left, one big line, the site at the bottom. For news and offers. */
function statement(p: z.output<typeof PictureSchema>, t: Theme, a: Assets): Node {
  return page(t, [
    el("div", { display: "flex", width: INNER, justifyContent: "space-between", alignItems: "center" },
      [logo(a, t, 110), p.label ? label(p.label, t) : null]),
    el("div", { display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center", width: INNER },
      [headline(p.headline, t, headlineSize(p.headline, 136), "left"), p.subline ? subline(p.subline, t, "left") : null]),
    el("div", { display: "flex", width: INNER, alignItems: "center" },
      [el("div", { display: "flex", width: 72, height: 8, backgroundColor: t.accent, marginRight: 24 }), site(t)]),
  ]);
}

/** Big logo on top, everything centered. For brand moments. */
function centered(p: z.output<typeof PictureSchema>, t: Theme, a: Assets): Node {
  return page(t, [
    el("div", { display: "flex", flexDirection: "column", flexGrow: 1, alignItems: "center", justifyContent: "center", width: INNER }, [
      logo(a, t, 220),
      el("div", { display: "flex", height: 72 }),
      p.label ? el("div", { display: "flex", marginBottom: 32 }, label(p.label, t)) : null,
      headline(p.headline, t, headlineSize(p.headline, 120), "center"),
      p.subline ? subline(p.subline, t, "center") : null,
    ]),
    site(t),
  ], "center");
}

/** A tag, a headline and up to three numbered points. For seller and buyer tips. */
function tip(p: z.output<typeof PictureSchema>, t: Theme, a: Assets): Node {
  const point = (text: string, i: number) =>
    el("div", { display: "flex", alignItems: "flex-start", marginTop: 36, width: INNER }, [
      el("div", { display: "flex", fontFamily: "Space Grotesk", fontSize: 44, color: t.accent, width: 72 }, String(i + 1)),
      el("div", { display: "flex", fontSize: 40, lineHeight: 1.35, width: INNER - 72 }, text),
    ]);
  return page(t, [
    p.label ? label(p.label, t) : null,
    el("div", { display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center", width: INNER }, [
      headline(p.headline, t, headlineSize(p.headline, 96), "left"),
      el("div", { display: "flex", height: 28 }),
      ...p.points.map(point),
    ]),
    el("div", { display: "flex", width: INNER, justifyContent: "space-between", alignItems: "center" }, [logo(a, t, 80), site(t)]),
  ]);
}

const LAYOUT = { statement, centered, tip };

/** The picture as JPEG bytes, 1080×1350. Throws if the words don't fit the rules above. */
export async function makePicture(input: Picture): Promise<Buffer> {
  const p = PictureSchema.parse(input);
  const a = await loadAssets();
  const svg = await satori(LAYOUT[p.layout](p, THEME[p.theme], a), { width: WIDTH, height: HEIGHT, fonts: a.fonts });
  // 4:4:4 keeps red text sharp; the default blurs color edges.
  return sharp(Buffer.from(svg)).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}
