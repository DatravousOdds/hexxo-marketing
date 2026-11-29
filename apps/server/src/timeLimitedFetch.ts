/** How long one call to Supabase may take. supabase-js sets no limit, so a hung Supabase would hold a call for minutes. */
export const SUPABASE_TIMEOUT_MS = 10_000;

/** fetch that gives up after `ms`, for handing to createClient's `global.fetch`. */
export const timeLimitedFetch = (ms: number): typeof fetch => (input, init) => {
  const limit = AbortSignal.timeout(ms);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
};
