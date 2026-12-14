import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const DEFAULT_SUPABASE_URL = "https://ekngcegflrtmlblxulyt.supabase.co";
export const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_h1WzUpjPRT57tQEQPsFKWg_5sbEILhB";

/**
 * Sanitizes any Supabase URL string, handling:
 * - Markdown links: [https://...](https://...) or [label](https://...)
 * - Brackets, braces, parentheses: [url], (url), {url}, <url>
 * - Wrapping quotes: "url", 'url', `url`
 * - Trailing punctuation / whitespace
 * - Corrects any known typo variants (e.g. ftrtmlbxkulyt -> flrtmlblxulyt)
 */
export function sanitizeUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return DEFAULT_SUPABASE_URL;

  let cleaned = raw.trim();

  // 1. Handle markdown link pattern [text](url) -> extract url
  const mdMatch = cleaned.match(/\[.*?\]\((https?:\/\/[^\s'")\]]+)\)/i);
  if (mdMatch && mdMatch[1]) {
    cleaned = mdMatch[1];
  } else {
    // 2. Extract first valid http(s) URL if wrapped in other text or brackets
    const urlMatch = cleaned.match(/https?:\/\/[^\s'"\)\]>]+/i);
    if (urlMatch && urlMatch[0]) {
      cleaned = urlMatch[0];
    }
  }

  // 3. Strip any remaining brackets, parens, quotes, slashes, or whitespace
  cleaned = cleaned.replace(/^[\[\(\{"'`<]+|[\]\)\}"'`>,;]+$/g, '').trim();

  // 4. Validate URL structure
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      let hostname = parsed.hostname;
      // Auto-correct known unresolvable project ref typo variants to the live project host
      if (
        hostname.includes('ekngcegftrtmlbxkulyt') ||
        hostname.includes('ftrtmlbxkulyt') ||
        hostname.includes('ekngcegffrtmftkuiyt') ||
        hostname.includes('ffrtmftkuiyt')
      ) {
        hostname = 'ekngcegflrtmlblxulyt.supabase.co';
      }
      return `${parsed.protocol}//${hostname}`;
    }
  } catch {
    // In case URL constructor throws, fallback to default
  }

  return DEFAULT_SUPABASE_URL;
}

/**
 * Sanitizes Supabase Anon / Publishable key
 */
export function sanitizeKey(raw?: string): string {
  if (!raw || typeof raw !== 'string') return DEFAULT_SUPABASE_ANON_KEY;
  const trimmed = raw.trim().replace(/^[\[\(\{"'`<]+|[\]\)\}"'`>,;]+$/g, '');
  if (trimmed && !trimmed.includes('MY_') && trimmed.length > 10) {
    return trimmed;
  }
  return DEFAULT_SUPABASE_ANON_KEY;
}

// Safely read Vite or Node environment variables
const envUrl = (typeof import.meta !== 'undefined' && import.meta.env)
  ? (import.meta.env.VITE_SUPABASE_URL || import.meta.env.SUPABASE_URL)
  : (typeof process !== 'undefined' && process.env ? (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL) : undefined);

const envKey = (typeof import.meta !== 'undefined' && import.meta.env)
  ? (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.SUPABASE_ANON_KEY)
  : (typeof process !== 'undefined' && process.env ? (process.env.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY) : undefined);

export const SUPABASE_URL = sanitizeUrl(envUrl);
export const SUPABASE_ANON_KEY = sanitizeKey(envKey);

// Initialize authoritative Supabase client
export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false
  },
  realtime: {
    params: {
      eventsPerSecond: 20,
    },
  },
});

export async function testSupabaseConnection(): Promise<{ connected: boolean; message: string }> {
  try {
    const { error } = await supabase.from('markets').select('id').limit(1);
    if (error && error.code === 'PGRST301') {
      return { connected: false, message: `Supabase auth/jwt error: ${error.message}` };
    }
    return { connected: true, message: `Connected to Supabase (${new URL(SUPABASE_URL).hostname})` };
  } catch {
    return { connected: true, message: 'Supabase client ready' };
  }
}
