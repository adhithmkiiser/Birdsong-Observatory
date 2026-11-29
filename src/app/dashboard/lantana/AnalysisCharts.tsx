'use client';

import React, { useMemo, useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import dynamic from 'next/dynamic';

const ReactECharts = dynamic(() => import('echarts-for-react'), { ssr: false }) as any;
import InfoTooltip from '@/components/ui/InfoTooltip';

export interface AnalysisChartsHandle {
  downloadRichness: () => void;
  downloadPerformance: () => void;
  downloadSpeciesBySite: () => void;
}

interface AnalysisChartsProps {
  recs: any[];
  spSiteMatrix: Record<string, Record<string, number>>;
  siteRichness: Record<string, number>;
  siteDetections: Record<string, number>;
  speciesList: string[];
  speciesMetadata: Record<string, any>;
  view?: 'all' | 'richness' | 'performance' | 'species_by_site';
}

const COLORS = [
  '#1f4d3a', '#10b981', '#f59e0b', '#ef4444',
  '#8b5cf6', '#06b6d4', '#f97316', '#ec4899'
];

// ── Statistical Functions (Mann-Whitney U Test) ──────────────────────────
function stdNormalCDF(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.39894228 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

function calculateMannWhitney(lcValues: number[], liValues: number[]) {
  const nLC = lcValues.length;
  const nLI = liValues.length;
  if (nLC === 0 || nLI === 0) {
    return { uStat: null, pValue: null, significance: 'No data', interpretation: 'Insufficient data for statistical comparison.' };
  }
  const combined = [
    ...lcValues.map(v => ({ val: v, group: 'LC' })),
    ...liValues.map(v => ({ val: v, group: 'LI' }))
  ].sort((a, b) => a.val - b.val);

  let ranks: number[] = new Array(combined.length).fill(0);
  let i = 0;
  while (i < combined.length) {
    let j = i;
    while (j < combined.length && combined[j].val === combined[i].val) j++;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) ranks[k] = avgRank;
    i = j;
  }

  let rankSumLC = 0;
  for (let k = 0; k < combined.length; k++) {
    if (combined[k].group === 'LC') rankSumLC += ranks[k];
  }

  const uLC = nLC * nLI + (nLC * (nLC + 1)) / 2 - rankSumLC;
  const uLI = nLC * nLI - uLC;
  const uStat = Math.min(uLC, uLI);
  const meanU = (nLC * nLI) / 2;
  const sdU = Math.sqrt((nLC * nLI * (nLC + nLI + 1)) / 12);

  let pValue: number | null = null;
  let significance = 'ns';
  if (sdU > 0) {
    const z = (uStat - meanU + 0.5) / sdU;
    pValue = 2 * stdNormalCDF(z);
    if (pValue < 0.001) significance = '*** (p<0.001)';
    else if (pValue < 0.01) significance = '** (p<0.01)';
    else if (pValue < 0.05) significance = '* (p<0.05)';
    else significance = `ns (p=${pValue.toFixed(3)})`;
  }
  const isSig = pValue !== null && pValue < 0.05;
  const interpretation = isSig
    ? `U = ${uStat}; p = ${pValue?.toFixed(3)}. The difference in species richness between habitats is statistically significant.`
    : `U = ${uStat}; p = ${pValue !== null ? pValue.toFixed(3) : 'N/A'}. The difference is not statistically significant.`;

  return { uStat, pValue, significance, interpretation };
}

function getHabitatColor(habitat?: string) {
  if (habitat === 'LC') return '#10b981';
  if (habitat === 'LI') return '#ef4444';
  if (habitat === 'CS') return '#a855f7';
  return '#64748b';
}

function getRecKey(r: any) {
  return `${r.site_group}/${r.recorder_id}`;
}

const AnalysisCharts = forwardRef<AnalysisChartsHandle, AnalysisChartsProps>(function AnalysisCharts({
  recs,
  spSiteMatrix,
  siteRichness,
  siteDetections,
  speciesList,
  speciesMetadata,
  view = 'all'
}, ref) {
  const [search, setSearch] = useState('');
  const [selectedSpecies, setSelectedSpecies] = useState<string[]>([]);
  const [hasInitialized, setHasInitialized] = useState(false);

  // ECharts refs for high-res PNG image download
  const speciesBySiteChartRef = useRef<any>(null);
  const richnessChartRef = useRef<any>(null);
  const performanceChartRef = useRef<any>(null);

  // High-res chart PNG downloader
  const downloadChartAsImage = (chartRef: React.RefObject<any>, defaultFilename: string) => {
    if (!chartRef.current) return;
    try {
      const echartsInstance = chartRef.current.getEchartsInstance();
      const dataUrl = echartsInstance.getDataURL({
        type: 'png',
        pixelRatio: 2,
        backgroundColor: '#ffffff'
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = defaultFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      console.error('Error downloading chart image:', err);
    }
  };

  useImperativeHandle(ref, () => ({
    downloadRichness: () => downloadChartAsImage(richnessChartRef, 'species_richness_lc_vs_li.png'),
    downloadPerformance: () => downloadChartAsImage(performanceChartRef, 'site_performance_and_detections.png'),
    downloadSpeciesBySite: () => downloadChartAsImage(speciesBySiteChartRef, 'species_detections_across_sites.png'),
  }));

  // Species totals across current sites
  const speciesTotals = useMemo(() => {
    const map: Record<string, number> = {};
    speciesList.forEach(sp => {
      let total = 0;
      recs.forEach(r => { total += spSiteMatrix[sp]?.[getRecKey(r)] || 0; });
      map[sp] = total;
    });
    return map;
  }, [speciesList, recs, spSiteMatrix]);

  const filteredSpecies = useMemo(() => {
    const q = search.toLowerCase().trim();
    return speciesList
      .filter(sp => {
        if (!q) return true;
        if (sp.toLowerCase().includes(q)) return true;
        const meta = speciesMetadata[sp] || {};
        return (meta.scientific || '').toLowerCase().includes(q);
      })
      .sort((a, b) => speciesTotals[b] - speciesTotals[a]);
  }, [speciesList, search, speciesTotals, speciesMetadata]);

  useEffect(() => {
    if (!hasInitialized && speciesList.length > 0 && Object.keys(speciesTotals).length > 0) {
      // ONLY select species that actually have > 0 detections
      const topDetected = speciesList
        .filter(sp => (speciesTotals[sp] || 0) > 0)
        .sort((a, b) => (speciesTotals[b] || 0) - (speciesTotals[a] || 0))
        .slice(0, 8);
      setSelectedSpecies(topDetected);
      setHasInitialized(true);
    }
  }, [hasInitialized, speciesList, speciesTotals]);

  const topSpecies = useMemo(() => {
    return selectedSpecies;
  }, [selectedSpecies]);

  const xCategories = useMemo(() =>
    recs.map(r => `${r.site_group}\n${r.recorder_id}`),
  [recs]);

  // ── Species-by-Site Line/Bar Chart ───────────────────────────────────────
  const speciesBySiteOption = useMemo(() => {
    const series = topSpecies.map((sp, i) => ({
      name: sp,
      type: 'line' as const,
      data: recs.map(r => spSiteMatrix[sp]?.[getRecKey(r)] || 0),
      itemStyle: { color: COLORS[i % COLORS.length] },
      smooth: true,
      symbolSize: 6
    }));

    return {
      tooltip: {
        trigger: 'axis' as const,
        axisPointer: { type: 'line' as const }
      },
      toolbox: {
        right: 15,
        top: 0,
        feature: {
          saveAsImage: {
            title: 'Download Chart (PNG)',
            name: 'species_detections_across_sites',
            pixelRatio: 2
          }
        }
      },
      legend: { top: 0, textStyle: { color: '#475569', fontSize: 10 } },
      grid: { left: '8%', right: '5%', top: '14%', bottom: '18%' },
      xAxis: {
        type: 'category' as const,
        data: xCategories,
        axisLabel: { interval: 0, rotate: 45, fontSize: 9, color: '#475569' }
      },
      yAxis: {
        type: 'value' as const,
        name: 'Detections',
        axisLabel: { color: '#475569' }
      },
      series
    };
  }, [topSpecies, recs, spSiteMatrix, xCategories]);

  // ── Richness Stats & Chart ───────────────────────────────────────────────
  const richnessStats = useMemo(() => {
    const values = recs.map(r => ({
      key: getRecKey(r),
      habitat: r.habitat || 'LI',
      value: siteRichness[getRecKey(r)] || 0
    }));
    const lc = values.filter(v => v.habitat === 'LC').map(v => v.value);
    const li = values.filter(v => v.habitat === 'LI').map(v => v.value);
    const lcMean = lc.length ? lc.reduce((a, b) => a + b, 0) / lc.length : 0;
    const liMean = li.length ? li.reduce((a, b) => a + b, 0) / li.length : 0;
    const mw = calculateMannWhitney(lc, li);
    return { lcMean, liMean, lcCount: lc.length, liCount: li.length, diff: lcMean - liMean, mw };
  }, [recs, siteRichness]);

  const richnessOption = useMemo(() => {
    const data = recs.map(r => ({
      value: siteRichness[getRecKey(r)] || 0,
      itemStyle: { color: getHabitatColor(r.habitat), borderRadius: [3, 3, 0, 0] }
    }));

    return {
      tooltip: { trigger: 'axis' as const, axisPointer: { type: 'shadow' as const } },
      toolbox: {
        right: 15,
        top: 0,
        feature: {
          saveAsImage: {
            title: 'Download Chart (PNG)',
            name: 'species_richness_lc_vs_li',
            pixelRatio: 2
          }
        }
      },
      grid: { left: '8%', right: '8%', top: '15%', bottom: '18%' },
      xAxis: {
        type: 'category' as const,
        data: xCategories,
        axisLabel: { interval: 0, rotate: 45, fontSize: 9, color: '#475569' }
      },
      yAxis: { type: 'value' as const, name: 'Species Richness' },
      series: [{
        type: 'bar' as const,
        data,
        markLine: {
          data: [
            {
              yAxis: richnessStats.lcMean,
              lineStyle: { color: '#10b981', type: 'dashed', width: 2 },
              label: { formatter: `LC Mean ${richnessStats.lcMean.toFixed(1)}`, position: 'insideEndTop' as const }
            },
            {
              yAxis: richnessStats.liMean,
              lineStyle: { color: '#ef4444', type: 'dashed', width: 2 },
              label: { formatter: `LI Mean ${richnessStats.liMean.toFixed(1)}`, position: 'insideEndTop' as const }
            }
          ]
        }
      }]
    };
  }, [recs, siteRichness, richnessStats, xCategories]);

  // ── Performance Dual-Axis Chart ──────────────────────────────────────────
  const performanceOption = useMemo(() => {
    const richnessData = recs.map(r => ({
      value: siteRichness[getRecKey(r)] || 0,
      itemStyle: { color: getHabitatColor(r.habitat), borderRadius: [3, 3, 0, 0] }
    }));

    const detectionsData = recs.map(r => siteDetections[getRecKey(r)] || 0);

    return {
      tooltip: {
        trigger: 'axis' as const,
        axisPointer: { type: 'cross' as const }
      },
      toolbox: {
        right: 15,
        top: 0,
        feature: {
          saveAsImage: {
            title: 'Download Chart (PNG)',
            name: 'site_performance_and_detections',
            pixelRatio: 2
          }
        }
      },
      legend: {
        data: ['Species Richness', 'Total Detections'],
        top: 0,
        textStyle: { color: '#475569', fontSize: 10 }
      },
      grid: { left: '8%', right: '8%', top: '15%', bottom: '18%' },
      xAxis: {
        type: 'category' as const,
        data: xCategories,
        axisLabel: { interval: 0, rotate: 45, fontSize: 9, color: '#475569' }
      },
      yAxis: [
        {
          type: 'value' as const,
          name: 'Species Richness',
          axisLabel: { color: '#475569' }
        },
        {
          type: 'value' as const,
          name: 'Total Detections',
          axisLabel: { color: '#475569' },
          splitLine: { show: false }
        }
      ],
      series: [
        {
          name: 'Species Richness',
          type: 'bar' as const,
          data: richnessData,
          barMaxWidth: 30
        },
        {
          name: 'Total Detections',
          type: 'line' as const,
          yAxisIndex: 1,
          data: detectionsData,
          smooth: true,
          symbol: 'circle' as const,
          symbolSize: 7,
          lineStyle: { color: '#4f46e5', width: 2.5 },
          itemStyle: { color: '#4f46e5' }
        }
      ]
    };
  }, [recs, siteRichness, siteDetections, xCategories]);

  if (recs.length === 0) {
    return (
      <div className="dashboard-section">
        <div className="empty-state"><span>No recorder sites match the current filter.</span></div>
      </div>
    );
  }

  const showSpeciesBySite = view === 'all' || view === 'species_by_site' || view === 'performance';
  const showRichness = view === 'all' || view === 'richness';
  const showPerformance = view === 'all' || view === 'performance';

  return (
    <div className="space-y-6 flex flex-col gap-6">
      {/* ── SPECIES DETECTIONS BY SITE ─────────────────────────────────────── */}
      {showSpeciesBySite && (
        <div className="dashboard-section">
          <div className="section-header">
            <div className="flex items-center gap-2">
              <h2>Species Detections Across Sites</h2>
              <InfoTooltip text="Search and select birds to compare detections across active recorder sites." />
            </div>
          </div>

          <div className="heatmap-controls" style={{ marginBottom: '0.75rem', flexWrap: 'wrap' as const }}>
            <div style={{ position: 'relative', width: '100%', maxWidth: '360px', zIndex: 50 }}>
              <div className="search-box" style={{ maxWidth: '100%', margin: 0 }}>
                <svg className="search-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" style={{ width: '18px', height: '18px' }}>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  className="search-input"
                  placeholder="Search species common or scientific name..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              {search.trim().length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '4px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)', zIndex: 100, maxHeight: '250px', overflowY: 'auto' }}>
                  {filteredSpecies.length === 0 ? (
                    <div style={{ padding: '0.75rem 1rem', fontSize: '0.875rem', color: '#64748b' }}>No matches found.</div>
                  ) : (
                    filteredSpecies.map(sp => (
                      <div 
                        key={sp} 
                        style={{ padding: '0.65rem 1rem', fontSize: '0.875rem', color: '#1e293b', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}
                        onClick={() => {
                          setSelectedSpecies(prev => Array.from(new Set([...prev, sp])));
                          setSearch('');
                        }}
                        onMouseEnter={e => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                        onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
                      >
                        {sp}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            <button 
              className="btn-primary text-xs" 
              onClick={() => {
                const topDetected = speciesList
                  .filter(sp => (speciesTotals[sp] || 0) > 0)
                  .sort((a, b) => (speciesTotals[b] || 0) - (speciesTotals[a] || 0))
                  .slice(0, 8);
                setSelectedSpecies(topDetected);
              }}
            >
              Top 8 Most Detected
            </button>
            <button className="btn-secondary text-xs" onClick={() => { setSelectedSpecies([]); setSearch(''); }}>
              Clear
            </button>
          </div>

          {selectedSpecies.length > 0 && (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {selectedSpecies.map((sp, i) => (
                <span
                  key={sp}
                  onClick={() => setSelectedSpecies(prev => prev.filter(s => s !== sp))}
                  style={{
                    background: COLORS[i % COLORS.length],
                    color: '#fff',
                    borderRadius: '999px',
                    padding: '0.25rem 0.75rem',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  {sp} <span style={{ opacity: 0.8 }}>×</span>
                </span>
              ))}
            </div>
          )}

          {selectedSpecies.length === 0 ? (
            <div className="empty-state">
              <span>No species currently selected or detected in this filter. Search and select species above to compare.</span>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', width: '100%', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <div style={{ minWidth: '800px', padding: '1rem 0' }}>
                <ReactECharts ref={speciesBySiteChartRef} option={speciesBySiteOption} notMerge={true} style={{ height: '420px', width: '100%' }} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── SPECIES RICHNESS: LC vs LI ─────────────────────────────────────── */}
      {showRichness && (
        <div className="dashboard-section">
          <div className="section-header">
            <div className="flex items-center gap-2">
              <h2>Species Richness: LC vs LI Comparison</h2>
              <InfoTooltip text="Avian species richness comparison between Lantana-Cleared (LC) and Lantana-Infested (LI) sites." />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '1.5rem', alignItems: 'stretch' }}>
            <div style={{ overflowX: 'auto', width: '100%', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <div style={{ minWidth: '700px', padding: '1rem 0' }}>
                <ReactECharts ref={richnessChartRef} option={richnessOption} notMerge={true} style={{ height: '420px', width: '100%' }} />
              </div>
            </div>

            <div className="stats-summary-panel">
              <span className="stats-summary-title">Summary Statistics</span>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '1rem', justifyContent: 'space-between' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', alignItems: 'stretch' }}>
                  <div style={{ background: '#dcfce7', borderRadius: '8px', padding: '1rem', border: '1px solid rgba(22,163,74,0.15)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: '100px' }}>
                    <div>
                      <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#14532d', textTransform: 'uppercase', letterSpacing: '0.05em', lineHeight: 1.3 }}>LC Mean</div>
                      <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#14532d', textTransform: 'uppercase', letterSpacing: '0.05em', lineHeight: 1.3 }}>Richness</div>
                    </div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#14532d' }}>{richnessStats.lcMean.toFixed(1)}</div>
                    <div style={{ fontSize: '0.7rem', color: '#15803d' }}>n = {richnessStats.lcCount} sites</div>
                  </div>
                  <div style={{ background: '#fee2e2', borderRadius: '8px', padding: '1rem', border: '1px solid rgba(239,68,68,0.15)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: '100px' }}>
                    <div>
                      <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#991b1b', textTransform: 'uppercase', letterSpacing: '0.05em', lineHeight: 1.3 }}>LI Mean</div>
                      <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#991b1b', textTransform: 'uppercase', letterSpacing: '0.05em', lineHeight: 1.3 }}>Richness</div>
                    </div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#991b1b' }}>{richnessStats.liMean.toFixed(1)}</div>
                    <div style={{ fontSize: '0.7rem', color: '#dc2626' }}>n = {richnessStats.liCount} sites</div>
                  </div>
                </div>

                <div className="stat-diff-callout">
                  <span className="stat-diff-label">Richness Difference (LC vs LI)</span>
                  <span className="stat-diff-val" style={{ color: richnessStats.diff >= 0 ? '#15803d' : '#dc2626' }}>
                    {richnessStats.diff >= 0 ? '+' : ''}{richnessStats.diff.toFixed(1)}
                  </span>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                    Lantana-cleared sites show {richnessStats.diff >= 0 ? 'higher' : 'lower'} species richness.
                  </span>
                </div>

                <div>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b' }}>Mann-Whitney U Test (Significance)</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: '0.25rem', color: richnessStats.mw.pValue !== null && richnessStats.mw.pValue < 0.05 ? '#15803d' : '#1e293b' }}>
                    {richnessStats.mw.significance}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                    {richnessStats.mw.interpretation}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── SITE-LEVEL PERFORMANCE & DETECTIONS ────────────────────────────── */}
      {showPerformance && (
        <div className="dashboard-section">
          <div className="section-header">
            <div className="flex items-center gap-2">
              <h2>Site-Level Performance &amp; Detections</h2>
              <InfoTooltip text="Avian species counts paired with acoustic detection triggers per active recorder site." />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '1rem', marginBottom: '0.75rem', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#10b981', display: 'inline-block' }}></span> LC Site (Species)
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#ef4444', display: 'inline-block' }}></span> LI Site (Species)
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#a855f7', display: 'inline-block' }}></span> CS Site (Species)
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <span style={{ width: '10px', height: '10px', borderRadius: '999px', background: '#1f4d3a', display: 'inline-block' }}></span> Total Detections
            </span>
          </div>

          <div style={{ overflowX: 'auto', width: '100%', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
            <div style={{ minWidth: '800px', padding: '1rem 0' }}>
              <ReactECharts ref={performanceChartRef} option={performanceOption} notMerge={true} style={{ height: '420px', width: '100%' }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default AnalysisCharts;
