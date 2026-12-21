import { UNSUBSCRIBE_LINK } from "../publish/email.js";
import type { Listing } from "./storeListings.js";

/**
 * The newsletter's look, taken from the store: the shell matches its marketing emails
 * (services/emailTemplates.js) and the products match its shop cards (product-card.css).
 * Mail apps aren't browsers: Outlook ignores flexbox and Gmail drops some CSS, so this is
 * tables with inline styles on purpose.
 */
// shortcut: colors, logo and social links are Hexxo's, not read from business.json; move them there when a second business uses the team.
const INK = "#070707", RED = "#f30c1e", BODY = "#3a3a3a", ON_BLACK = "#b9b9c0", BORDER = "#e5e7eb", CANVAS = "#f4f4f2";
const MUTED = "#666666"; // a step darker than the store's #7d7d7d, which is hard to read this small
const HEAD = "'Space Grotesk','Helvetica Neue',Helvetica,Arial,sans-serif";
const TEXT = "Inter,'Helvetica Neue',Helvetica,Arial,sans-serif";
const SOCIAL = [
  ["https://www.instagram.com/hexxo.store", "Instagram"],
  ["https://www.tiktok.com/@hexxo.shop", "TikTok"],
  ["https://x.com/hexxostore", "X"],
] as const;

// Product names are typed by sellers, so everything going into the HTML is escaped: a name can't add a link or a script.
export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const money = (dollars: number) => `$${dollars.toLocaleString("en-US")}`;
// Sellers often put the brand in the name already ("Supreme Cherries Tee"); don't say it twice.
export const title = (l: Listing) =>
  l.brand && !l.name.toLowerCase().includes(l.brand.toLowerCase()) ? `${l.brand} ${l.name}` : l.name;

// Edit swaps the words between these. Everything put inside is escaped, so words can't contain one.
const INTRO = ["<!--intro-->", "<!--/intro-->"] as const;
const PREHEADER = ["<!--preheader-->", "<!--/preheader-->"] as const;
const swap = (html: string, [open, close]: readonly [string, string], inner: string) =>
  html.slice(0, html.indexOf(open) + open.length) + inner + html.slice(html.indexOf(close));

const introHtml = (intro: string) => intro.trim().split(/\n\s*\n/)
  .map((p) => `<p style="margin:0 0 10px;font:400 16px/1.5 ${TEXT};color:${ON_BLACK};">${escape(p)}</p>`).join("\n");

export const hasIntro = (html: string) => html.includes(INTRO[0]);
/** The same email with a new opening and inbox preview line. */
export const withWords = (html: string, words: { intro: string; preheader: string }) =>
  swap(swap(html, INTRO, introHtml(words.intro)), PREHEADER, escape(words.preheader));

const table = (rows: string, style = "", attrs = `width="100%"`) =>
  `<table role="presentation" ${attrs} cellpadding="0" cellspacing="0" border="0" style="${style}">${rows}</table>`;

type Link = (url: string) => string;

const photo = (l: Listing, href: string) => l.image?.startsWith("https://")
  ? `<a href="${href}"><img src="${escape(l.image)}" alt="${escape(title(l))}" width="165" style="display:block;width:100%;height:auto;border:0;border-radius:16px;"></a>` : "";

/** Name, size and condition, then price, in the order the shop's cards show them. */
function words(l: Listing, href: string) {
  const meta = [l.size && `Size ${l.size}`, l.condition].filter(Boolean).join(" | ");
  const off = l.originalPrice !== null && l.price < l.originalPrice ? Math.round((1 - l.price / l.originalPrice) * 100) : 0;
  return [
    `<p style="margin:10px 0 4px;font:600 15px/1.35 ${TEXT};"><a href="${href}" style="color:${INK};text-decoration:none;">${escape(title(l))}</a></p>`,
    meta && `<p style="margin:0 0 4px;font:400 13px/1.4 ${TEXT};color:${MUTED};text-transform:capitalize;">${escape(meta)}</p>`,
    `<p style="margin:0;font:600 16px/1.5 ${TEXT};color:${INK};">${money(l.price)}`,
    off > 0 && ` <span style="font-size:13px;font-weight:400;color:${MUTED};text-decoration:line-through;">${money(l.originalPrice!)}</span>` +
      ` <span style="display:inline-block;padding:1px 5px;border-radius:4px;background:${RED};color:#ffffff;font-size:11px;line-height:1.5;white-space:nowrap;">${off}% OFF</span>`,
    `</p>`,
  ].filter(Boolean).join("");
}

/**
 * A grid: three products across, two on a phone (the page's <style> does the phone part). When products don't
 * fill the last row, a black tile to the shop takes the empty places, so the grid never has a hole.
 * The boxes sit side by side like words on a line, so nothing may come between them, not even a space.
 */
// shortcut: the old Outlook for Windows ignores a box's width and may stack them in one column; add Outlook-only table cells if customers use it.
function products(items: Listing[], link: Link, shop: string) {
  const box = (columns: number, inner: string, phone = "half") =>
    `<div class="${phone}" style="display:${columns > 0 ? "inline-block" : "none"};width:${columns * 33.33}%;vertical-align:top;"><div style="padding:0 6px 26px;">${inner}</div></div>`;
  const cards = items.map((l) => {
    const href = escape(link(l.url));
    return box(1, photo(l, href) + words(l, href));
  });
  const empty = (3 - (items.length % 3)) % 3; // places left in the last row on a computer
  const oddOnPhone = items.length % 2 === 1;
  // As tall as the photos beside it: the store's are 3:4.
  const tile = table(`<tr><td class="tile" height="220" align="center" valign="middle" bgcolor="${INK}" style="height:220px;padding:0 10px;border-radius:16px;background:${INK};"><a href="${shop}" style="display:block;font:700 20px/1.2 ${HEAD};color:#ffffff;text-decoration:none;">There's more <span style="color:${RED};">on&nbsp;Hexxo.</span><span style="display:block;margin-top:10px;font:600 14px/1.4 ${TEXT};color:#ffffff;">Browse the shop&nbsp;&rarr;</span></a></td></tr>`);
  return `<div>${cards.join("")}${empty > 0 || oddOnPhone ? box(empty, tile, oddOnPhone ? "half" : "none") : ""}</div>`;
}

export function newsletterHtml({ preheader, intro, sections, link, website, name, postalAddress }: {
  preheader: string; intro: string; sections: Array<[string, Listing[]]>; link: Link; website: string; name: string; postalAddress: string;
}): string {
  const page = (path: string) => escape(link(new URL(path, website).href));
  const logo = escape(new URL("/images/Hexxo_Bg_Removed.png", website).href);
  const small = `font:400 13px/1.6 ${TEXT};color:${MUTED};`;

  const header = table(`<tr>
<td><a href="${page("/")}"><img src="${logo}" width="52" height="49" alt="${escape(name)}" style="display:block;border:0;color:#ffffff;font:700 20px/1 ${HEAD};"></a></td>
<td align="right" style="font:700 12px/1.4 ${TEXT};letter-spacing:0.16em;text-transform:uppercase;color:#ffffff;">Buy &middot; Sell &middot; Authenticate</td>
</tr>`);

  const hero = `<span style="display:inline-block;padding:6px 10px;background:${RED};font:700 11px/1 ${TEXT};letter-spacing:0.12em;text-transform:uppercase;color:#ffffff;">Weekly drop</span>
<h1 class="h1" style="margin:16px 0 12px;font:700 38px/1.05 ${HEAD};letter-spacing:-0.02em;color:#ffffff;">New <span style="color:${RED};">this week.</span></h1>
${INTRO[0]}${introHtml(intro)}${INTRO[1]}`;

  const body = sections.filter(([, items]) => items.length > 0).map(([heading, items]) =>
    `<h2 style="margin:0 6px 18px;font:700 26px/1.2 ${HEAD};letter-spacing:-0.01em;color:${INK};">${escape(heading)}</h2>\n${products(items, link, page("/shop"))}`).join("\n");

  const button = table(`<tr><td bgcolor="${RED}" style="border-radius:6px;background:${RED};"><a href="${page("/shop")}" style="display:block;padding:16px 28px;text-align:center;font:700 19px/1 ${TEXT};color:#ffffff;text-decoration:none;">Shop everything&nbsp;&rarr;</a></td></tr>`, "margin:4px 0 32px;");

  const social = table(`<tr>
<td style="padding-top:16px;font:700 12px/1.4 ${TEXT};letter-spacing:0.12em;text-transform:uppercase;color:${INK};">Follow ${escape(name)}</td>
<td align="right" style="padding-top:16px;">${SOCIAL.map(([href, site]) =>
    `<a href="${href}" style="display:inline-block;padding:8px 0 8px 16px;font:600 14px/1.4 ${TEXT};color:${INK};">${site}</a>`).join("")}</td>
</tr>`, `border-top:1px solid ${BORDER};`);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escape(name)}</title>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&amp;family=Inter:wght@400;600;700&amp;display=swap" rel="stylesheet">
<style>@media (max-width:620px){.box{width:100%!important}.px{padding-left:20px!important;padding-right:20px!important}.grid{padding-left:14px!important;padding-right:14px!important}.half{display:inline-block!important;width:50%!important}.none{display:none!important}.tile{height:205px!important}.h1{font-size:32px!important}}</style>
</head>
<body style="margin:0;padding:0;background:${CANVAS};">
<div style="display:none;max-height:0;overflow:hidden;">${PREHEADER[0]}${escape(preheader)}${PREHEADER[1]}</div>
${table(`<tr><td align="center" style="padding:24px 8px;">
${table(`<tr><td class="px" bgcolor="${INK}" style="background:${INK};padding:20px 40px;border-radius:12px 12px 0 0;">${header}</td></tr>
<tr><td class="px" bgcolor="${INK}" style="background:${INK};padding:8px 40px 24px;">${hero}</td></tr>
<tr><td class="grid" bgcolor="#ffffff" style="background:#ffffff;padding:36px 34px 0;">${body}</td></tr>
<tr><td class="px" bgcolor="#ffffff" style="background:#ffffff;padding:0 40px 24px;border-radius:0 0 12px 12px;">${button}
${social}</td></tr>
<tr><td class="px" align="center" style="padding:24px 40px 8px;">
<p style="margin:0;${small}">${escape(postalAddress)}<br>You're getting this because you opted in to ${escape(name)} emails.</p>
<p style="margin:0;${small}"><a href="${UNSUBSCRIBE_LINK}" style="display:inline-block;padding:12px 16px;font-size:14px;color:${BODY};">Unsubscribe</a></p>
</td></tr>`, "width:600px;max-width:600px;", `class="box" width="600"`)}
</td></tr>`, `background:${CANVAS};`, `width="100%" bgcolor="${CANVAS}"`)}
</body>
</html>`;
}
