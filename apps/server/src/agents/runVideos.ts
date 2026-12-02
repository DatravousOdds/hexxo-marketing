// Run with `npm run draft:videos`. Drafts next week's video scripts into the
// queue in Supabase, where they wait for your approval on the dashboard.
import Anthropic from "@anthropic-ai/sdk";
import { BUSINESS } from "@hexxo/shared";
import { SupabaseQueueStore } from "../store/supabaseStore.js";
import { nextSunday } from "./social.js";
import { draftVideoWeek } from "./videos.js";

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("The writer saves drafts to Supabase. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in apps/server/.env.");
  process.exit(1);
}

const weekOf = nextSunday(new Date(), BUSINESS.timezone);
console.log(`Drafting video scripts for the week of ${weekOf}...`);
try {
  const store = new SupabaseQueueStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { saved, skipped, usage } = await draftVideoWeek(store, new Anthropic(), weekOf, BUSINESS);
  for (const item of saved) {
    const hook = item.content.kind === "clip" ? item.content.hook : "";
    console.log(`  ${item.scheduledFor}  ${hook}`);
  }
  for (const reason of skipped) console.log(`  skipped  ${reason}`);
  console.log(`${saved.length} scripts waiting for you on the dashboard. Tokens used: ${usage.input_tokens} in, ${usage.output_tokens} out.`);
} catch (e) {
  if (e instanceof Anthropic.AuthenticationError) {
    console.error("Claude rejected the API key. Check ANTHROPIC_API_KEY in apps/server/.env.");
  } else {
    console.error(e instanceof Error ? e.message : e);
    if (!process.env.ANTHROPIC_API_KEY) console.error("Tip: add ANTHROPIC_API_KEY to apps/server/.env.");
  }
  process.exitCode = 1;
}
