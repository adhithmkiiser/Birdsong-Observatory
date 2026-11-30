import { createClient } from '@supabase/supabase-js';

const VPS_SUPABASE_URL = 'https://140.245.237.11.sslip.io';
const VPS_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYmlyZHNvbmdfc2VydmljZSIsImlzcyI6ImJpcmRzb25nLWF1dGgiLCJpYXQiOjE3OTU3NTkxOTksImV4cCI6MTk1MzQzOTE5OX0.thhqJc6yWQi5ZfvGu4WoJDzyUrFRjR8fiMHq823QyaE';

// If deployment still has the expired/quota-locked Supabase Cloud URL in environment variables, automatically route to the Oracle VPS database
const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const isLegacySupabase = !envUrl || envUrl.includes('supabase.co') || envUrl.includes('whimtlnyjobiuwtvnlzx');

export const SUPABASE_URL = isLegacySupabase ? VPS_SUPABASE_URL : envUrl;
export const SUPABASE_SERVICE_ROLE_KEY = isLegacySupabase
  ? VPS_SERVICE_ROLE_KEY
  : (process.env.SUPABASE_SERVICE_ROLE_KEY || VPS_SERVICE_ROLE_KEY);

// This client has admin privileges and bypasses Row-Level Security.
// Never expose this on the client-side.
export const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
  global: {
    fetch: (url, options) => {
      // Allow up to 120 seconds for heavy database operations (e.g. bulk purge, trash-table archiving, large rollups)
      return fetch(url, {
        ...options,
        signal: options?.signal || AbortSignal.timeout(120000),
      });
    },
  },
});
