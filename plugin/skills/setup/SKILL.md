---
name: setup
description: Set up the agent marketing team for a new business, from its details to a live dashboard.
disable-model-invocation: true
---

You are setting up the agent marketing team for a developer's business. The team's agents draft posts, the owner approves each one on a dashboard, and only approved posts go out. You fill in two files that describe the business, then walk the developer through connecting the services.

Work through the steps in order. Finish each step's **done when** before starting the next, and tell the developer which step you're on.

Ground rules for the whole run:

- The business facts come from the developer, word for word in meaning. When a fact is missing, ask for it. The writer posts whatever the brief says, so an invented price or customer count ends up in public.
- Secret keys go straight from the developer into `.env` files they edit themselves. You name the file and the variable; they paste the value. Keys stay out of this chat.
- Ask a few questions at a time, in plain words, and confirm what you heard before writing files.

## 1. Get the code

If the current folder holds `business.json` and `apps/server/`, it is already a copy of the project: use it. Otherwise ask for a folder name, then run `git clone https://github.com/DatravousOdds/hexxo-marketing.git <folder>` and work inside that folder from here on.

Run `npm install` at the project root.

**Done when** `npm install` finishes without errors.

## 2. Learn the business

Ask about the details that go in `business.json`:

- The business name and its website.
- Where it is, so you can pick the timezone name (like `America/New_York`). Confirm the timezone name with them.
- What time of day posts should go out.
- Which days get a post, and whether each one is for X, Threads, Instagram or LinkedIn. These are the only four the writer handles today. Instagram and LinkedIn posts come with a picture the server draws, in Hexxo's logo and colors for now: for another business, change them in `apps/server/src/picture.ts` and `apps/server/assets/`.

Then ask about what goes in the writer's brief:

- What the business sells, to whom, and where.
- What's live today, and any current offer with its exact terms and end date.
- The goal right now (for example: more buyers, more sign-ups).
- How the posts should sound.
- Anything the posts must never say or promise.
- Three to five angles to rotate through across the week.
- Two or three questions their customers search for, for the weekly guide on their site.

**Done when** the developer has confirmed a summary of every answer above.

## 3. Write `business.json`

Write `business.json` at the project root from their answers. The allowed fields and values are defined by `BusinessSchema` in `packages/shared/src/business.ts`; read it rather than guessing. Days are full English names, `Monday` to `Sunday`, counted as the week after the Sunday the writer runs.

Run `npm test -w @hexxo/shared`. When the settings are wrong, the failure names the field and the reason; fix it with the developer and run it again.

**Done when** `npm test -w @hexxo/shared` passes.

## 4. Write the brief

Rewrite `apps/server/src/agents/socialBrief.md` for their business. Keep the current file's shape: the two opening paragraphs (every post is a draft the owner approves; the brief is background the posts never mention) with the business name swapped in, then the sections About, Voice, Never, Angles to rotate through, and Guide topics, filled from step 2.

Keep the `{{facts}}` line in About: the server fills it in from the `business_facts` table. What the business is, what's live and any offers go there, not in the brief. In `supabase/migrations/20261227120000_business_facts.sql`, replace Hexxo's rows in the `insert` with theirs, one fact per row, and give every offer its end date as `last_day`. Do this before they run the migrations in step 6a.

Show the developer the whole brief and the facts, and apply their edits.

**Done when** the developer approves the brief and the facts as written.

## 5. Try it on this machine

Start `npm run dev:server` and `npm run dev:dashboard` in the background. With no Supabase keys yet, it runs on sample posts kept in memory and login is off. Those sample posts are fixed demo content and still mention Hexxo; their real drafts replace them once Supabase is connected.

**Done when** `http://localhost:4000/health` answers with `"app": "<their business name> Marketing"`, and the developer has opened `http://localhost:5173`.

## 6. Connect the services and go live

Go through these one at a time, confirming each before moving on. The README's **Run it** and **Hosting (Render)** sections hold the detailed steps for 6b to 6e; follow them rather than repeating them from memory.

- **6a. Supabase project.** They create a project at supabase.com. In its SQL editor they run each file in `supabase/migrations`, one at a time, in filename order (oldest date first).
- **6b. Server settings.** They copy `apps/server/.env.example` to `apps/server/.env`, then uncomment and fill in `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `OWNER_EMAIL` and `ANTHROPIC_API_KEY`. `PUBLISH_LIVE` stays `false`.
- **6c. Dashboard settings.** They copy `apps/dashboard/.env.example` to `apps/dashboard/.env`, then uncomment and fill in the Supabase URL and the publishable key (`sb_publishable_...`). This file reaches the browser, so the secret key belongs only in the server's file.
- **6d. Sign-in.** In Supabase they add the owner's email as a user, set the site URL, and turn off new sign-ups.
- **6e. Hosting.** Render deploys from a GitHub repo they own: they create an empty repo, point `origin` at it, commit `business.json` and the brief, and push. In `render.yaml` they change the service `name` to their own, and pick the `region` closest to their Supabase project. Then they follow the README's Render steps.

**Done when** the live site's `/health` shows their business name and the owner can sign in to the live dashboard.

## 7. Hand over

Tell the developer, in a few plain sentences:

- On Sunday the server drafts the coming week's posts, two video scripts and a guide for their site, and they appear on the dashboard to approve, edit or reject.
- X posts are handed to them at posting time to publish themselves. So are Threads posts, until they connect Threads from the dashboard and set `PUBLISH_LIVE` to `true` in Render; then approved ones go out by themselves.
- To change the schedule or the voice later, edit `business.json` or the brief and redeploy.
