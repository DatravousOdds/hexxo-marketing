// Run with `npm run draft:social`. Drafts next week's X, Threads, Instagram and LinkedIn posts into
// the queue in Supabase, where they wait for your approval on the dashboard.
import Anthropic from "@anthropic-ai/sdk";
import { BUSINESS } from "@hexxo/shared";
import { SupabaseQueueStore } from "../store/supabaseStore.js";
import { draftSocialWeek, nextSunday } from "./social.js";

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("The writer saves drafts to Supabase. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in apps/server/.env.");
  process.exit(1);
}

const weekOf = nextSunday(new Date(), BUSINESS.timezone);
console.log(`Drafting social posts for the week of ${weekOf}...`);
try {
  const store = new SupabaseQueueStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { saved, skipped, usage } = await draftSocialWeek(store, new Anthropic(), weekOf, BUSINESS);
  for (const item of saved) {
    const caption = "caption" in item.content ? item.content.caption : "";
    console.log(`  ${item.channel.padEnd(8)} ${item.scheduledFor}  ${caption}`);
  }
  for (const reason of skipped) console.log(`  skipped  ${reason}`);
  console.log(`${saved.length} drafts waiting for you on the dashboard. Tokens used: ${usage.input_tokens} in, ${usage.output_tokens} out.`);
} catch (e) {
  if (e instanceof Anthropic.AuthenticationError) {
    console.error("Claude rejected the API key. Check ANTHROPIC_API_KEY in apps/server/.env.");
  } else {
    console.error(e instanceof Error ? e.message : e);
    // The SDK reports "no credentials" as a plain Error, so hint from the env instead.
    if (!process.env.ANTHROPIC_API_KEY) console.error("Tip: add ANTHROPIC_API_KEY to apps/server/.env.");
  }
  process.exitCode = 1;
}
