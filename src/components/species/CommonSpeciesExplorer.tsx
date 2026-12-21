'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Bird, Search, Calendar, Clock, MapPin, Volume2, TreePine, ShieldAlert, Layers, ChevronRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useDashboardStore } from '@/lib/store/useDashboardStore';
import { SPECIES_MASTER_LIST, normalizeSpeciesImageUrl } from '@/lib/speciesMasterData';
import InfoTooltip from '@/components/ui/InfoTooltip';

const ReactECharts = dynamic(() => import('echarts-for-react'), { ssr: false });

interface Props {
  p_project_names: string[] | null;
  p_site_name: string;
  p_recorder_name: string;
}

export default function CommonSpeciesExplorer({ p_project_names, p_site_name, p_recorder_name }: Props) {
  const { confidenceThreshold } = useDashboardStore();

  const [allSpeciesList, setAllSpeciesList] = useState<any[]>([]);
  const [selectedSpeciesName, setSelectedSpeciesName] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [loadingSpecies, setLoadingSpecies] = useState(true);
  const [imgError, setImgError] = useState(false);
  const [analytics, setAnalytics] = useState<{
    total: number;
    monthly: { month: string; count: number }[];
    hourly: { hour: number; count: number }[];
    sites: { site_name: string; count: number }[];
  }>({ total: 0, monthly: [], hourly: [], sites: [] });
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgError(false);
  }, [selectedSpeciesName]);

  // Click outside search suggestions
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // 1. Fetch all detected species for this project
  useEffect(() => {
    let isCurrent = true;
    async function loadSpecies() {
      setLoadingSpecies(true);
      try {
        const [{ data: topSp, error: topErr }, { data: spMaster, error: spErr }] = await Promise.all([
          supabase.rpc('get_top_species', {
            p_limit: 200,
            p_project_names,
            p_site_name,
            p_recorder_name,
            p_confidence: confidenceThreshold
          }),
          supabase.from('species').select('*')
        ]);
        if (!isCurrent) return;
        if (topErr) console.error('[CommonSpeciesExplorer] get_top_species error:', topErr);
        if (spErr) console.error('[CommonSpeciesExplorer] species load error:', spErr);

        const masterMap = new Map<string, any>();
        (spMaster || []).forEach((s: any) => {
          const key = String(s.common_name || '').toLowerCase().trim();
          if (key) masterMap.set(key, s);
        });

        const localFallbackMap = new Map<string, any>();
        SPECIES_MASTER_LIST.forEach((s) => {
          localFallbackMap.set(s.common_name.toLowerCase().trim(), s);
        });

        if (topSp && topSp.length > 0) {
          const enriched = topSp.map((t: any) => {
            const key = t.common_name.toLowerCase().trim();
            const m = masterMap.get(key) || {};
            const local = localFallbackMap.get(key);
            const rawImg = m.image_link || local?.image_url || '';
            return {
              ...local,
              ...m,
              image_link: rawImg ? normalizeSpeciesImageUrl(rawImg) : '',
              common_name: t.common_name,
              count: Number(t.count)
            };
          });
          setAllSpeciesList(enriched);
          const stillExists = selectedSpeciesName && enriched.some((s: any) => s.common_name.toLowerCase() === selectedSpeciesName.toLowerCase());
          if ((!selectedSpeciesName || !stillExists) && enriched[0]) {
            setSelectedSpeciesName(enriched[0].common_name);
          }
        } else if (spMaster && spMaster.length > 0) {
          const enrichedMaster = spMaster.map((m: any) => {
            const local = localFallbackMap.get((m.common_name || '').toLowerCase().trim());
            const rawImg = m.image_link || local?.image_url || '';
            return {
              ...local,
              ...m,
              image_link: rawImg ? normalizeSpeciesImageUrl(rawImg) : ''
            };
          });
          setAllSpeciesList(enrichedMaster);
          if (!selectedSpeciesName && enrichedMaster[0]) {
            setSelectedSpeciesName(enrichedMaster[0].common_name);
          }
        }
      } finally {
        if (isCurrent) setLoadingSpecies(false);
      }
    }
    loadSpecies();
    return () => { isCurrent = false; };
  }, [p_project_names, p_site_name, p_recorder_name, confidenceThreshold]);

  // 2. Fetch detailed species analytics when selected
  useEffect(() => {
    if (!selectedSpeciesName) return;
    let isCurrent = true;
    async function fetchAnalytics() {
      setLoadingAnalytics(true);
      try {
        const { data, error } = await supabase.rpc('get_species_analytics', {
          p_common_name: selectedSpeciesName,
          p_project_names,
          p_site_name,
          p_recorder_name,
          p_confidence: confidenceThreshold
        });
        if (!isCurrent) return;
        if (error) console.error('[CommonSpeciesExplorer] get_species_analytics error:', error);
        if (data && !error) {
          setAnalytics(data);
        }
      } catch (err) {
        if (isCurrent) console.error('Error fetching species analytics:', err);
      } finally {
        if (isCurrent) setLoadingAnalytics(false);
      }
    }
    fetchAnalytics();
    return () => { isCurrent = false; };
  }, [selectedSpeciesName, p_project_names, p_site_name, p_recorder_name, confidenceThreshold]);

  // Active species metadata
  const currentSpeciesMeta = useMemo(() => {
    return allSpeciesList.find(s => String(s.common_name || '').toLowerCase() === selectedSpeciesName.toLowerCase()) || null;
  }, [allSpeciesList, selectedSpeciesName]);

  // Filtered dropdown suggestions
  const filteredSuggestions = useMemo(() => {
    if (!searchQuery.trim()) return allSpeciesList.slice(0, 10);
    const q = searchQuery.toLowerCase().trim();
    return allSpeciesList.filter(s =>
      s.common_name?.toLowerCase().includes(q) ||
      s.scientific_name?.toLowerCase().includes(q)
    ).slice(0, 15);
  }, [allSpeciesList, searchQuery]);

  // ── Monthly Chart Option ──
  const monthlyChartOption = useMemo(() => {
    const months = (analytics.monthly || []).map(m => {
      const parts = m.month.split('-');
      if (parts.length === 2) {
        const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
        return d.toLocaleString('default', { month: 'short', year: 'numeric' });
      }
      return m.month;
    });
    const counts = (analytics.monthly || []).map(m => m.count);

    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params: any) => {
          const p = params[0];
          return `<div style="font-family:Inter,sans-serif;padding:4px 8px"><div style="font-weight:700">${p.name}</div><div style="font-size:12px;color:#1f4d3a;margin-top:2px">Acoustic Detections: <strong>${p.value?.toLocaleString()}</strong></div></div>`;
        }
      },
      grid: { top: 20, right: 20, bottom: 40, left: 50 },
      xAxis: {
        type: 'category',
        data: months,
        axisLabel: { fontSize: 11, color: '#475569' }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, color: '#64748b' },
        splitLine: { lineStyle: { stroke: '#f1f5f9' } }
      },
      series: [{
        name: 'Calls',
        type: 'bar',
        data: counts,
        barMaxWidth: 36,
        itemStyle: { color: '#1f4d3a', borderRadius: [6, 6, 0, 0] }
      }]
    };
  }, [analytics.monthly]);

  // ── Hourly / Diurnal Chart Option ──
  const hourlyChartOption = useMemo(() => {
    const hourLabels = Array.from({ length: 24 }, (_, i) => `${i.toString().padStart(2, '0')}:00`);
    const countMap = new Map<number, number>();
    (analytics.hourly || []).forEach(h => countMap.set(h.hour, h.count));
    const data = hourLabels.map((_, i) => countMap.get(i) || 0);

    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params: any) => {
          const p = params[0];
          return `<div style="font-family:Inter,sans-serif;padding:4px 8px"><div style="font-weight:700">Time: ${p.name}</div><div style="font-size:12px;color:#0284c7;margin-top:2px">Detections: <strong>${p.value?.toLocaleString()} calls</strong></div></div>`;
        }
      },
      grid: { top: 20, right: 20, bottom: 40, left: 50 },
      xAxis: {
        type: 'category',
        data: hourLabels,
        axisLabel: { interval: 1, fontSize: 10, color: '#475569' }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, color: '#64748b' },
        splitLine: { lineStyle: { stroke: '#f1f5f9' } }
      },
      series: [{
        name: 'Detections',
        type: 'bar',
        data,
        barMaxWidth: 20,
        itemStyle: { color: '#0284c7', borderRadius: [5, 5, 0, 0] }
      }]
    };
  }, [analytics.hourly]);

  const getIUCNStyle = (status?: string | null) => {
    const s = String(status || '').toUpperCase();
    if (s.includes('CR')) return 'bg-rose-700 text-white border-rose-800';
    if (s.includes('EN')) return 'bg-rose-600 text-white border-rose-700';
    if (s.includes('VU')) return 'bg-amber-600 text-white border-amber-700';
    if (s.includes('NT')) return 'bg-amber-500 text-slate-900 border-amber-600';
    return 'bg-emerald-800 text-emerald-100 border-emerald-900';
  };

  return (
    <div className="dashboard-section space-y-6">
      {/* Header & Quick Selector */}
      <div className="section-header flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#dde1dc]">
        <div>
          <div className="flex items-center gap-2">
            <Bird className="w-5 h-5 text-[#1f4d3a]" />
            <h2 className="text-lg font-bold text-[#1a1f1c]">Avian Species Ecology &amp; Temporal Distribution</h2>
            <InfoTooltip text="Inspect full ecological profile, vocalization timeline, and per-station detection distribution for any detected bird species." />
          </div>
          <p className="text-xs text-[#5a635d] mt-1">
            Explore feeding guild, habitat stratum, IUCN status, monthly trends, and recording station metrics.
          </p>
        </div>

        {/* Search & Autocomplete Box */}
        <div className="relative w-full md:w-80" ref={searchBoxRef}>
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#5a635d] absolute left-3 pointer-events-none" />
            <input
              type="text"
              placeholder="Search or select species..."
              value={searchQuery}
              onFocus={() => setShowDropdown(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setShowDropdown(true);
              }}
              className="w-full pl-9 pr-3 py-2.5 bg-white border border-[#dde1dc] rounded-xl text-xs font-semibold text-[#1a1f1c] placeholder:text-[#8a928c] focus:outline-none focus:border-[#1f4d3a] focus:ring-2 focus:ring-[#1f4d3a]/10 shadow-2xs transition-all"
            />
          </div>

          {showDropdown && filteredSuggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-[#dde1dc] rounded-xl shadow-lg max-h-64 overflow-y-auto z-50 divide-y divide-[#f0f2f0]">
              {filteredSuggestions.map((sp) => (
                <div
                  key={sp.common_name}
                  onClick={() => {
                    setSelectedSpeciesName(sp.common_name);
                    setSearchQuery('');
                    setShowDropdown(false);
                  }}
                  className={`p-2.5 flex items-center justify-between cursor-pointer hover:bg-[#f0f7f3] transition-colors ${
                    selectedSpeciesName === sp.common_name ? 'bg-[#f0f7f3] font-bold' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-white border border-[#cbd5e1] overflow-hidden flex-shrink-0 flex items-center justify-center">
                      {sp.image_link ? (
                        <img
                          src={sp.image_link}
                          alt={sp.common_name}
                          className="w-full h-full object-cover"
                          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      ) : (
                        <Bird className="w-4 h-4 text-slate-300" />
                      )}
                    </div>
                    <div>
                      <div className="text-xs text-[#1a1f1c] font-semibold">{sp.common_name}</div>
                      <div className="text-[10px] text-[#5a635d] italic">{sp.scientific_name || 'Species'}</div>
                    </div>
                  </div>
                  {sp.count !== undefined && (
                    <span className="text-[10px] font-mono font-bold text-[#1f4d3a] bg-[#e8f3ed] px-2.5 py-0.5 rounded-full border border-[#c4ded0]">
                      {sp.count.toLocaleString()} calls
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Grid: Profile Card (Left) + Analytics Charts (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* LEFT COLUMN: Ecological Profile Card (5 cols) */}
        <div className="lg:col-span-5 bg-white border border-[#dde1dc] rounded-2xl p-5 flex flex-col justify-between shadow-xs">
          <div className="space-y-4">
            {/* Image Banner */}
            <div className="relative h-64 w-full bg-white rounded-xl overflow-hidden border border-[#cbd5e1] flex items-center justify-center">
              {!loadingSpecies && currentSpeciesMeta?.image_link && !imgError ? (
                <img
                  src={currentSpeciesMeta.image_link}
                  alt={selectedSpeciesName}
                  className="w-full h-full object-cover"
                  onError={() => setImgError(true)}
                />
              ) : null}
              <div className="absolute top-3 right-3 flex items-center gap-1.5">
                <span className={`text-[10px] font-black uppercase px-3 py-1 rounded-full border shadow-xs ${getIUCNStyle(currentSpeciesMeta?.iucn_status)}`}>
                  {currentSpeciesMeta?.iucn_status || 'Least Concern'}
                </span>
                {currentSpeciesMeta?.endemic_status && currentSpeciesMeta.endemic_status !== 'No' && (
                  <span className="text-[10px] font-black uppercase px-3 py-1 rounded-full bg-[#1f4d3a] text-white border border-[#16382a] shadow-xs">
                    Endemic
                  </span>
                )}
              </div>
            </div>

            {/* Title & Scientific Name */}
            <div>
              <h3 className="text-xl font-bold text-[#1a1f1c] tracking-tight">{selectedSpeciesName}</h3>
              <p className="text-sm italic text-[#5a635d] font-serif">
                {currentSpeciesMeta?.scientific_name || 'Aves species'}
              </p>
            </div>

            {/* Audio Sample Player if link available */}
            {currentSpeciesMeta?.audio_link && (
              <div className="p-3.5 rounded-xl bg-[#f0f7f3] border border-[#c4ded0] space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1f4d3a]">
                  <Volume2 className="w-4 h-4" />
                  <span>Acoustic Vocalization Sample</span>
                </div>
                <audio controls className="w-full h-8" src={currentSpeciesMeta.audio_link}>
                  Your browser does not support the audio element.
                </audio>
              </div>
            )}

            {/* Ecological Badges Matrix */}
            <div className="grid grid-cols-2 gap-2.5 text-xs font-medium">
              <div className="p-3 rounded-xl bg-[#f8faf8] border border-[#dde1dc]">
                <div className="text-[10px] uppercase font-bold text-[#5a635d] flex items-center gap-1">
                  <TreePine className="w-3 h-3 text-[#1f4d3a]" /> Feeding Guild
                </div>
                <div className="text-xs font-bold text-[#1a1f1c] mt-0.5">
                  {currentSpeciesMeta?.guild || 'Insectivore / Frugivore'}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#f8faf8] border border-[#dde1dc]">
                <div className="text-[10px] uppercase font-bold text-[#5a635d] flex items-center gap-1">
                  <Layers className="w-3 h-3 text-[#1f4d3a]" /> Habitat Preference
                </div>
                <div className="text-xs font-bold text-[#1a1f1c] mt-0.5">
                  {currentSpeciesMeta?.habitat || 'Montane Forest / Tea'}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#f8faf8] border border-[#dde1dc]">
                <div className="text-[10px] uppercase font-bold text-[#5a635d] flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3 text-[#1f4d3a]" /> Foraging Stratum
                </div>
                <div className="text-xs font-bold text-[#1a1f1c] mt-0.5">
                  {currentSpeciesMeta?.foraging_stratum || 'Canopy / Understory'}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#f8faf8] border border-[#dde1dc]">
                <div className="text-[10px] uppercase font-bold text-[#5a635d] flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#1f4d3a]" /> Vocal Activity
                </div>
                <div className="text-xs font-bold text-[#1a1f1c] mt-0.5">
                  {currentSpeciesMeta?.vocal_activity || 'Dawn & Dusk Chorus'}
                </div>
              </div>
            </div>

            {/* Total Detections in Current Scope */}
            <div className="p-4 rounded-xl bg-gradient-to-r from-[#1f4d3a] to-[#16382a] text-white flex items-center justify-between shadow-xs">
              <div>
                <div className="text-[10px] uppercase tracking-wider font-semibold text-white/80">Project Detections</div>
                <div className="text-xl font-bold font-mono mt-0.5">{analytics.total.toLocaleString()} calls</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-white/80">Stations Active</div>
                <div className="text-xl font-bold font-mono mt-0.5">{analytics.sites?.length || 0} sites</div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Temporal Distribution & Station Breakdown (7 cols) */}
        <div className="lg:col-span-7 space-y-6">

          {/* Chart 1: Detection Across Months / Time */}
          <div className="bg-white border border-[#dde1dc] rounded-2xl p-5 shadow-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-[#dde1dc] mb-3">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#1f4d3a]" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#1a1f1c]">
                  Detection Activity Across Months
                </h4>
              </div>
              <span className="text-[10px] font-mono text-[#5a635d] bg-[#f8faf8] px-2.5 py-0.5 rounded-full border border-[#dde1dc]">Season 2026 Distribution</span>
            </div>
            {loadingSpecies || loadingAnalytics ? (
              <div className="h-48 flex items-center justify-center text-xs text-[#8a928c]">
                Loading monthly detection records...
              </div>
            ) : analytics.monthly && analytics.monthly.length > 0 ? (
              <ReactECharts option={monthlyChartOption} style={{ height: '200px', width: '100%' }} />
            ) : (
              <div className="h-48 flex items-center justify-center text-xs text-[#8a928c]">
                No monthly detection records found for this species.
              </div>
            )}
          </div>

          {/* Chart 2: Diurnal Activity Patterns (0600-0900 & 1600-1900) */}
          <div className="bg-white border border-[#dde1dc] rounded-2xl p-5 shadow-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-[#dde1dc] mb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#0284c7]" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#1a1f1c]">
                  Diurnal Vocalization by Hour of Day
                </h4>
              </div>
              <span className="text-[10px] font-mono text-[#5a635d] bg-[#f8faf8] px-2.5 py-0.5 rounded-full border border-[#dde1dc]">Local Time (06:00-09:00 &amp; 16:00-19:00)</span>
            </div>
            {loadingSpecies || loadingAnalytics ? (
              <div className="h-44 flex items-center justify-center text-xs text-[#8a928c]">
                Loading diurnal activity...
              </div>
            ) : analytics.hourly && analytics.hourly.length > 0 ? (
              <ReactECharts option={hourlyChartOption} style={{ height: '180px', width: '100%' }} />
            ) : (
              <div className="h-44 flex items-center justify-center text-xs text-[#8a928c]">
                No diurnal activity recorded.
              </div>
            )}
          </div>

          {/* Station Distribution Table */}
          <div className="bg-white border border-[#dde1dc] rounded-2xl p-5 shadow-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-[#dde1dc] mb-3">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#1f4d3a]" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#1a1f1c]">
                  Detection Distribution Across Survey Stations
                </h4>
              </div>
              <span className="text-[10px] font-mono text-[#5a635d] bg-[#f8faf8] px-2.5 py-0.5 rounded-full border border-[#dde1dc]">Per-Station Breakdown</span>
            </div>

            {analytics.sites && analytics.sites.length > 0 ? (
              <div className="divide-y divide-[#f0f2f0]">
                {analytics.sites.map((st) => {
                  const pct = analytics.total > 0 ? ((st.count / analytics.total) * 100).toFixed(1) : '0.0';
                  return (
                    <div key={st.site_name} className="py-2.5 px-2 rounded-lg hover:bg-[#f8faf8] transition-colors flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <ChevronRight className="w-3.5 h-3.5 text-[#1f4d3a]" />
                        <span className="font-semibold text-[#1a1f1c]">{st.site_name}</span>
                      </div>
                      <div className="flex items-center gap-3 font-mono">
                        <span className="text-[11px] text-[#5a635d]">{pct}%</span>
                        <span className="font-bold text-[#1f4d3a] bg-[#f0f7f3] px-2.5 py-0.5 rounded-full border border-[#c4ded0]">
                          {st.count.toLocaleString()} calls
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-[#8a928c]">
                No station breakdown available.
              </div>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}
