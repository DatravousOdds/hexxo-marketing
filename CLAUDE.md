# Project Overview
Hexxo's marketing agent team, built from the "Hexxo Agent Marketing Team Plan" doc. Agents draft posts, videos, emails, SEO/GEO work and outreach; nothing is published, sent or paid for without the owner's approval in the dashboard.

Companion to the Hexxo store repo (H2T-Ecommerce-App). Store code does not live here.

# Tech Stack
- **Dashboard:** React + TypeScript + Tailwind v4 (Vite)
- **Server:** Node + TypeScript + Express (ES modules), run with tsx in development
- **Shared:** `@hexxo/shared` package for types and zod schemas used by both apps
- **Database/Auth:** Supabase (Postgres + Supabase Auth). Row Level Security on; only the server touches tables with the service_role key
- **Claude:** Anthropic TypeScript SDK (@anthropic-ai/sdk)
- **Hosting:** Render, one always-on service (`render.yaml`) serving the server and the built dashboard

# Project Structure
```
apps/
  dashboard/    # approval dashboard (approve / edit / reject)
  server/       # scheduler, agents, draft queue, publishers
packages/
  shared/       # QueueItem type, zod schemas, shared constants
```

# Setup & Commands
```bash
npm install            # at the repo root; links the workspaces
npm run dev:server     # http://localhost:4000/health
npm run dev:dashboard  # http://localhost:5173 (proxies /api to the server)
npm run typecheck      # strict TypeScript across all parts
```

# Conventions
- **Modules:** ES Modules (`import`/`export`) everywhere
- **File naming:** camelCase (React components PascalCase)
- **Secrets:** only in `apps/server/.env`, never in the dashboard or in commits. `apps/dashboard/.env` holds public values only: the Supabase URL and the publishable (`sb_publishable_`) key
- **Safety:** every publisher goes through one gate; nothing posts, sends or spends without an approved item

# Current Priorities
- Ensure runtime efficiently and scalability
Work one task at a time — don't jump ahead to later items unless explicitly asked.

# Code Style
- Please use claude opus & claude fable for code explanations 
- Act as a senior developer pairing with me, not an autopilot:
- Explain the *why* behind code, not just the *what*
- Make responses concise and straight to the point but with understanding
- Help me understand the codebase design and tradeoffs, don't just hand me a solution
- Stay scoped to the current task only, unless told otherwise
- Help me, don't do the work for me unless ask and if instructed explain how you got the answer
- Help shift your focus from memorizing syntax to mastering problem decomposition and system predictability.
- Any new complex implementation, needs to be broken down to smaller pieces 

# Constraints
- Do not write code without explanation
- Do not write any private information or code
- Do not assume, always validate and confirm with me 
- Do not write malicious code or code that doesn't meet standard quality/security practices
- Do not push code to production or GitHub without my explicit approval
- Do not write out the logic for me, help me develop the logic