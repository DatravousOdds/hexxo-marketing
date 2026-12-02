// Run with `npm run draft:newsletter`. Reads the store's listings and drafts the
// next Thursday newsletter into the queue in Supabase, where it waits for your approval.
import Anthropic from "@anthropic-ai/sdk";
import { BUSINESS } from "@hexxo/shared";
import { SupabaseQueueStore } from "../store/supabaseStore.js";
import { draftNewsletter, newsletterWeek } from "./newsletter.js";
import { activeListings, weeklyHighlights } from "./storeListings.js";

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORE_FIREBASE_PROJECT_ID, STORE_FIREBASE_API_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !STORE_FIREBASE_PROJECT_ID || !STORE_FIREBASE_API_KEY) {
  console.error("The newsletter needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORE_FIREBASE_PROJECT_ID and STORE_FIREBASE_API_KEY in apps/server/.env.");
  process.exit(1);
}

const now = new Date();
const weekOf = newsletterWeek(now, BUSINESS.timezone);
console.log(`Drafting the newsletter for the week of ${weekOf}...`);
try {
  const source = { projectId: STORE_FIREBASE_PROJECT_ID, apiKey: STORE_FIREBASE_API_KEY, website: BUSINESS.website };
  const highlights = weeklyHighlights(await activeListings(source, now), now);
  const store = new SupabaseQueueStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const result = await draftNewsletter(store, new Anthropic(), weekOf, BUSINESS, highlights);
  if (!result) {
    console.log("Nothing new was listed this week, so there's no newsletter.");
  } else {
    const { item, usage } = result;
    console.log(`  ${item.scheduledFor}  ${"subject" in item.content ? item.content.subject : ""}`);
    console.log(`Waiting for you on the dashboard. Tokens used: ${usage.input_tokens} in, ${usage.output_tokens} out.`);
  }
} catch (e) {
  if (e instanceof Anthropic.AuthenticationError) {
    console.error("Claude rejected the API key. Check ANTHROPIC_API_KEY in apps/server/.env.");
  } else {
    console.error(e instanceof Error ? e.message : e);
    if (!process.env.ANTHROPIC_API_KEY) console.error("Tip: add ANTHROPIC_API_KEY to apps/server/.env.");
  }
  process.exitCode = 1;
}
