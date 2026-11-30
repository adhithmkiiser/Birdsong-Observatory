import { createClient } from '@supabase/supabase-js';

const VPS_SUPABASE_URL = 'https://140.245.237.11.sslip.io';
const VPS_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiZGFzaGJvYXJkX3JvIiwiaXNzIjoiYmlyZHNvbmctYXV0aCIsImlhdCI6MTc5NTc0OTg4NywiZXhwIjoyMTExMTA5ODg3fQ.jrwG3-FnlvzFTAddY_a86LnbGDnAl7QFv9y77hQFgoU';

// If deployment still has the expired/quota-locked Supabase Cloud URL in environment variables, automatically route to the Oracle VPS database
const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const isLegacySupabase = !envUrl || envUrl.includes('supabase.co') || envUrl.includes('whimtlnyjobiuwtvnlzx');

export const SUPABASE_URL = isLegacySupabase ? VPS_SUPABASE_URL : envUrl;
export const SUPABASE_ANON_KEY = isLegacySupabase
  ? VPS_ANON_KEY
  : (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || VPS_ANON_KEY);

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
  global: {
    fetch: (url, options) => {
      return fetch(url, {
        ...options,
        signal: options?.signal || AbortSignal.timeout(60000),
      });
    },
  },
});

/**
 * Realtime hook helper for subscribing to new Live BirdNET acoustic detections.
 */
export function subscribeToLiveDetections(onNewDetection: (payload: any) => void) {
  const channel = supabase
    .channel('realtime_live_detections')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_detections' }, (payload) => {
      onNewDetection(payload.new);
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Realtime hook helper for station telemetry updates.
 */
export function subscribeToStationHealth(onStationUpdate: (payload: any) => void) {
  const channel = supabase
    .channel('realtime_recorders_registry')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'recorders_registry' }, (payload) => {
      onStationUpdate(payload.new);
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
