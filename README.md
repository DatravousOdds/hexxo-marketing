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
npm run draft:social   # AI writer, by hand: drafts next week's X and Threads posts. The server also runs it every Sunday (needs ANTHROPIC_API_KEY + Supabase)
```

Copy `apps/server/.env.example` to `apps/server/.env` for local settings. `.env` files are never committed.

With Supabase keys set, the dashboard needs a sign-in and only one account may use it:

- `OWNER_EMAIL` in `apps/server/.env`. The server won't start without it.
- `apps/dashboard/.env`, copied from `apps/dashboard/.env.example`: the Supabase URL and the **publishable** key, never the secret one.
- In Supabase: add that email under Authentication → Users, set Authentication → URL Configuration to `http://localhost:5173`, and turn off new sign-ups.

Without Supabase keys, everything runs on sample data in memory and login is off.
