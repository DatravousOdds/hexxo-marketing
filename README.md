# hexxo-marketing

Hexxo's marketing agent team: a dashboard where you approve, edit or reject drafts, and a server that runs the agents and posts only what you approved.

## Layout

```
apps/dashboard    React + TypeScript + Tailwind (Vite)
apps/server       Node + TypeScript + Express
packages/shared   Types and zod schemas used by both apps (@hexxo/shared)
```

## Run it

```bash
npm install            # once, at the repo root (links the workspaces)
npm run dev:server     # http://localhost:4000/health
npm run dev:dashboard  # http://localhost:5173 (proxies /api to the server)
npm run typecheck      # strict TypeScript across all three parts
npm test               # shared, server and dashboard tests
npm run draft:social   # AI writer, by hand: drafts next week's X, Threads, Instagram and LinkedIn posts (Instagram always with a picture, the others about half the time). The server also runs it every Sunday (needs ANTHROPIC_API_KEY + Supabase)
npm run draft:videos   # by hand: drafts next week's two video scripts (Tuesday and Friday, 7pm). The server also runs it every Sunday
npm run draft:newsletter # by hand: drafts Thursday's newsletter from the store's new listings. The server also runs it every Wednesday (also needs STORE_FIREBASE_* and EMAIL_POSTAL_ADDRESS)
```

Copy `apps/server/.env.example` to `apps/server/.env` for local settings. `.env` files are never committed.

The business itself lives in three places: `business.json` (name, website, timezone, posting time and which days post where), `apps/server/src/agents/socialBrief.md` (how the writer should sound, what it must never say, and its angles), and the `business_facts` table in Supabase (what is true right now, including promotions). To change a fact, edit its row in Supabase; the next draft uses it, no deploy needed. Give a promotion a `last_day` and the writers stop hearing about it for anything that goes out later. To retire a fact, set a `last_day` that has passed. The server checks `business.json` when it starts and stops with the reason if anything is wrong.

With Supabase keys set, the dashboard needs a sign-in and only one account may use it:

- `OWNER_EMAIL` in `apps/server/.env`. The server won't start without it.
- `apps/dashboard/.env`, copied from `apps/dashboard/.env.example`: the Supabase URL and the **publishable** key, never the secret one.
- In Supabase: add that email under Authentication → Users, set Authentication → URL Configuration to `http://localhost:5173`, and turn off new sign-ups.

Without Supabase keys, everything runs on sample data in memory and login is off.

## Hosting (Render)

`render.yaml` describes one always-on Render service ($7 Starter) that runs the server, its timers, and the built dashboard at one address. Every merge to `main` goes live.

1. In Render: **New → Blueprint**, pick this repo. Render reads `render.yaml` and asks for each secret: the same values as `apps/server/.env` and `apps/dashboard/.env`.
2. When it's live, copy its address (`https://<name>.onrender.com`). In Supabase → Authentication → URL Configuration, set **Site URL** to it and add it under **Redirect URLs**, so sign-in emails link to the live dashboard. Keep `http://localhost:5173` in Redirect URLs for local work.
3. Check `https://<name>.onrender.com/health`, then sign in.

Real posting stays off until you set `PUBLISH_LIVE` to `true` in Render (type `false` when Render first asks). With it on and Threads connected from the dashboard, approved Threads posts go out by themselves at their time (Threads fetches a post's picture from a link, so the server first saves it in the public `newsletter-photos` bucket), and the connection renews itself. With it on and `RESEND_API_KEY` and `EMAIL_FROM` set, approved newsletters go out by themselves at their time to everyone on your Resend segment named `newsletter`. Resend skips anyone who unsubscribed. The newsletter's product photos are small copies (about 18 times lighter) the server saves in the public Supabase Storage bucket `newsletter-photos`, made by the migrations; a photo it can't copy goes out full size. With `STORE_FIREBASE_SERVICE_ACCOUNT` set too (a read-only key, see `apps/server/.env.example`), the server fills that segment every hour with the customers who switched the newsletter on in their store settings, or ticked the email box at signup and never switched it off. Unconfigured channels come to you to post.

## LinkedIn company page

Enable Community Management API access for the LinkedIn app with `w_organization_social` and `rw_organization_admin`. In Auth, register the dashboard URL followed by `/api/linkedin/callback`. Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` in Render. Connect from the dashboard as the page administrator. If you manage multiple pages, set `LINKEDIN_ORGANIZATION_ID` to the numeric Hexxo page ID before connecting.

The weekly writer drafts a Tuesday post, some weeks with a picture and some without. With live posting on, only approved posts publish at their scheduled time. Reconnect before the expiration date shown on the dashboard.

## Guides for your site

Every Sunday the server also drafts one guide: a page that answers something people search for. Topics come from **Guide topics** in `socialBrief.md`, top to bottom, and then the writer picks its own. It's due Saturday at 10am, so you have all week to read it. Once you approve it, it goes live at that time (with `PUBLISH_LIVE` on): your store reads live guides from `/api/guides`, a public list of approved guides only.

## Use it for your own business

This repo is also a Claude Code plugin. In Claude Code, in an empty folder:

```
/plugin marketplace add DatravousOdds/hexxo-marketing
/plugin install marketing-team@hexxo-marketing
/marketing-team:setup
```

The setup asks about your business, writes your `business.json` and writer's brief, runs it on your machine, then walks you through Supabase, your keys and Render.
