import { createClient } from '@supabase/supabase-js';

const VPS_DB_URL = 'https://140.245.237.11.sslip.io';
const VPS_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYmlyZHNvbmdfc2VydmljZSIsImlzcyI6ImJpcmRzb25nLWF1dGgiLCJpYXQiOjE3OTU3NTkxOTksImV4cCI6MTk1MzQzOTE5OX0.thhqJc6yWQi5ZfvGu4WoJDzyUrFRjR8fiMHq823QyaE';

const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const isLegacyEndpoint = !envUrl || envUrl.includes('supabase.co') || envUrl.includes('whimtlnyjobiuwtvnlzx');

export const DB_URL = isLegacyEndpoint ? VPS_DB_URL : envUrl;
export const DB_SERVICE_ROLE_KEY = isLegacyEndpoint
  ? VPS_SERVICE_ROLE_KEY
  : (process.env.SUPABASE_SERVICE_ROLE_KEY || VPS_SERVICE_ROLE_KEY);

// Server-side admin client with service role privileges. Bypasses Row-Level Security.
export const dbAdmin = createClient(DB_URL, DB_SERVICE_ROLE_KEY, {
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

// Backward compatibility aliases
export const supabaseAdmin = dbAdmin;
export const SUPABASE_URL = DB_URL;
export const SUPABASE_SERVICE_ROLE_KEY = DB_SERVICE_ROLE_KEY;
