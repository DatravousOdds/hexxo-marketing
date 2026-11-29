import type { RequestHandler } from "express";
import { createClient, isAuthApiError } from "@supabase/supabase-js";

/** Whose sign-in this token is. null means Supabase says it's not a valid sign-in (expired, signed out, fake). */
export type EmailForToken = (token: string) => Promise<string | null>;

/** How long one sign-in check may take. supabase-js sets no limit, so a hung Supabase would hold each request for minutes. */
const AUTH_TIMEOUT_MS = 10_000;

export function supabaseEmailForToken(url: string, serviceRoleKey: string): EmailForToken {
  const db = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const limit = AbortSignal.timeout(AUTH_TIMEOUT_MS);
        return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
      },
    },
  });
  return async (token) => {
    const { data, error } = await db.auth.getUser(token);
    // Supabase rejecting the token (403 bad_jwt for a bad or expired one) means signed out.
    // An outage or a rate limit throws instead: signing out would force a new email link,
    // and Supabase's built-in email sending is heavily rate-limited.
    if (error) {
      if (isAuthApiError(error) && error.status < 500 && error.status !== 429) return null;
      throw error;
    }
    return data.user.email ?? null;
  };
}

/** Lets a request through only if it carries the owner's sign-in. */
export function requireOwner(ownerEmail: string, emailForToken: EmailForToken): RequestHandler {
  const owner = ownerEmail.trim().toLowerCase();
  return async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return res.status(401).json({ error: "Sign in to use the dashboard" });
    try {
      const email = await emailForToken(token);
      if (!email) return res.status(401).json({ error: "Your sign-in has expired. Sign in again." });
      if (email.toLowerCase() !== owner) return res.status(403).json({ error: "This account can't use the dashboard" });
      next();
    } catch (e) {
      next(e);
    }
  };
}
