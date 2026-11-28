import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { DEFAULT_AVIAN_PLACEHOLDER } from '@/lib/speciesMasterData';
import fs from 'fs/promises';
import path from 'path';

// 60-second in-memory cache for aggregated species to prevent DB query amplification
let cachedAllSpecies: { timestamp: number; results: any[] } | null = null;
const DETECTED_CACHE_TTL_MS = 60 * 1000;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') || '').toLowerCase().trim().slice(0, 100);

  if (cachedAllSpecies && Date.now() - cachedAllSpecies.timestamp < DETECTED_CACHE_TTL_MS) {
    let filtered = cachedAllSpecies.results;
    if (q) {
      filtered = filtered.filter((r: any) =>
        String(r.common_name).toLowerCase().includes(q) ||
        String(r.scientific_name).toLowerCase().includes(q)
      );
    }
    return NextResponse.json({ total_results: filtered.length, species: filtered });
  }

  // Load local species master metadata
  const filePath = path.join(process.cwd(), 'public', 'species_data.json');
  let byScientific: Record<string, any> = {};
  let byCommon: Record<string, any> = {};
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    byScientific = parsed.byScientific || {};
    byCommon = parsed.byCommon || {};
  } catch (err) {
    console.warn('Could not read species_data.json:', err);
  }

  // Fetch reference species and sites for ID resolution
  const [{ data: dbSpecies }, { data: dbSites }] = await Promise.all([
    supabase.from('species').select('id, common_name, scientific_name'),
    supabase.from('sites').select('id, name, project_id')
  ]);

  const speciesLookup = new Map<number, { common_name: string; scientific_name: string }>();
  (dbSpecies || []).forEach((s: any) => {
    speciesLookup.set(Number(s.id), { common_name: s.common_name, scientific_name: s.scientific_name });
  });

  const sitesLookup = new Map<number, { name: string; project_id: string }>();
  (dbSites || []).forEach((s: any) => {
    sitesLookup.set(Number(s.id), { name: s.name, project_id: s.project_id });
  });

  // Fetch detections across all three pipelines (Live, PAM, Restoration)
  const fetchChunkedDets = async (table: string, targetChunks: number = 3) => {
    const promises = [];
    for (let i = 0; i < targetChunks; i++) {
      const offset = i * 1000;
      promises.push(
        supabase
          .from(table)
          .select('species_id, site_pk, recorder_id, project_id, detected_at')
          .range(offset, offset + 999)
          .then(res => res.data || [])
      );
    }
    const chunks = await Promise.all(promises);
    return chunks.flat();
  };

  const [liveDets, pamDets, restoDets] = await Promise.all([
    supabase.from('live_detections').select('common_name, scientific_name, recorder_id, project_name, site_name, timestamp').limit(1000).then(r => r.data || []),
    fetchChunkedDets('pam_detections', 3),
    fetchChunkedDets('resto_detections', 3)
  ]);

  const normalizedLive = (liveDets || []).map((r: any) => ({
    common_name: r.common_name,
    scientific_name: r.scientific_name,
    recorder_id: r.recorder_id || 'Rec_01',
    project_name: r.project_name || 'Live Observatory',
    site_name: r.site_name || 'Live Site',
    timestamp: r.timestamp || new Date().toISOString()
  }));

  const normalizedPam = (pamDets || []).map((r: any) => {
    const sp = speciesLookup.get(Number(r.species_id));
    const site = sitesLookup.get(Number(r.site_pk));
    return {
      common_name: sp?.common_name || `Species #${r.species_id}`,
      scientific_name: sp?.scientific_name || '',
      recorder_id: r.recorder_id || 'Rec_01',
      project_name: r.project_id || site?.project_id || 'PAM Survey',
      site_name: site?.name || `Site ${r.site_pk}`,
      timestamp: r.detected_at || new Date().toISOString()
    };
  });

  const normalizedResto = (restoDets || []).map((r: any) => {
    const sp = speciesLookup.get(Number(r.species_id));
    const site = sitesLookup.get(Number(r.site_pk));
    return {
      common_name: sp?.common_name || `Species #${r.species_id}`,
      scientific_name: sp?.scientific_name || '',
      recorder_id: r.recorder_id || 'LC_01',
      project_name: r.project_id || site?.project_id || 'Lantana Restoration',
      site_name: site?.name || `Site ${r.site_pk}`,
      timestamp: r.detected_at || new Date().toISOString()
    };
  });

  const rows = [...normalizedLive, ...normalizedPam, ...normalizedResto].filter(
    (r) => r.common_name && r.common_name.toLowerCase() !== 'nocall'
  );

  // Dedupe by recorder/timestamp/species
  const seen = new Set<string>();
  const unique = rows.filter((r: any) => {
    const key = `${r.recorder_id}|${r.timestamp}|${r.common_name}|${r.scientific_name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Aggregate by species
  const speciesMap: Record<string, any> = {};
  unique.forEach((r: any) => {
    const sci = r.scientific_name || 'Unknown';
    const comm = r.common_name || 'Unknown';
    const key = sci.toLowerCase() !== 'unknown' ? sci.toLowerCase() : comm.toLowerCase();
    if (!speciesMap[key]) {
      speciesMap[key] = {
        common_name: comm,
        scientific_name: sci,
        first_seen: r.timestamp,
        last_seen: r.timestamp,
        recorders: {} as Record<string, number>,
        projects: {} as Record<string, number>,
        sites: {} as Record<string, number>,
        count: 0
      };
    }
    const s = speciesMap[key];
    s.count++;
    s.recorders[r.recorder_id] = (s.recorders[r.recorder_id] || 0) + 1;
    s.projects[r.project_name || 'Unknown'] = (s.projects[r.project_name || 'Unknown'] || 0) + 1;
    s.sites[r.site_name || 'Unknown'] = (s.sites[r.site_name || 'Unknown'] || 0) + 1;
    const t = new Date(r.timestamp).getTime();
    if (new Date(s.first_seen).getTime() > t) s.first_seen = r.timestamp;
    if (new Date(s.last_seen).getTime() < t) s.last_seen = r.timestamp;
  });

  // Build results matched with local species master
  let results = Object.values(speciesMap).map((s: any) => {
    const sciKey = String(s.scientific_name).toLowerCase();
    const commKey = String(s.common_name).toLowerCase();
    const master = byScientific[sciKey] || byCommon[commKey] || {};
    const byProject = Object.entries(s.projects)
      .map(([project_name, count]) => ({ project_name, count: Number(count) }))
      .sort((a: any, b: any) => b.count - a.count);
    const bySite = Object.entries(s.sites)
      .map(([site_name, count]) => ({ site_name, count: Number(count) }))
      .sort((a: any, b: any) => b.count - a.count);
    const byRecorder = Object.entries(s.recorders)
      .map(([recorder_id, count]) => ({ recorder_id, count: Number(count) }))
      .sort((a: any, b: any) => b.count - a.count);

    return {
      id: `spc-detected-${sciKey || commKey}`,
      taxa_id: 0,
      common_name: master.common_name || s.common_name,
      scientific_name: master.scientific_name || s.scientific_name,
      square_url: master.image_url || DEFAULT_AVIAN_PLACEHOLDER,
      image_url: master.image_url || DEFAULT_AVIAN_PLACEHOLDER,
      attribution: master.image_url ? 'Wikimedia Commons' : 'Bioacoustic Detection',
      iucn_status: (master.iucn_status || 'Least Concern').toUpperCase().replace(/_/g, ' '),
      guild: master.guild || 'Unknown',
      habitat: master.habitat || 'Unknown',
      foraging_stratum: master.foraging_stratum || 'Unknown',
      vocal_activity: master.vocal_activity || 'Unknown',
      endemic_status: master.endemic_status || 'No',
      indicator_group: master.indicator_group || '',
      total_detections: s.count,
      first_seen: s.first_seen,
      last_seen: s.last_seen,
      by_project: byProject,
      by_site: bySite,
      by_recorder: byRecorder,
      top_project: byProject[0] || null,
      top_site: bySite[0] || null,
      top_recorder: byRecorder[0] || null
    };
  });

  // Sort by total detections descending
  results.sort((a, b) => b.total_detections - a.total_detections);

  // Cache the full aggregated list for 60 seconds
  cachedAllSpecies = { timestamp: Date.now(), results };

  if (q) {
    results = results.filter((r: any) =>
      String(r.common_name).toLowerCase().includes(q) ||
      String(r.scientific_name).toLowerCase().includes(q)
    );
  }

  return NextResponse.json({ total_results: results.length, species: results });
}
