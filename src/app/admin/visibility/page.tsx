'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Eye, 
  EyeOff, 
  ShieldCheck, 
  Lock, 
  Globe, 
  Layers, 
  Database, 
  Radio, 
  MapPin, 
  LineChart, 
  Clock, 
  Grid, 
  BarChart3, 
  Leaf, 
  Cpu, 
  Bird, 
  CheckSquare, 
  FileText, 
  Check, 
  AlertCircle,
  Sparkles,
  Sliders,
  Activity,
  PanelLeftOpen,
  PanelLeftClose
} from 'lucide-react';
import { useRole } from '@/components/layout/RoleContext';
import { supabase } from '@/lib/supabase';
import { AdminNavTabs } from '@/components/admin/AdminNavTabs';

type DashboardType = 'commonPam' | 'lantanaPam' | 'liveRecorder';

interface MenuTabDefinition {
  id: string;
  name: string;
  description: string;
  icon: React.ElementType;
  defaultPublic: boolean;
}

const COMMON_PAM_TABS: MenuTabDefinition[] = [
  { id: 'summary', name: '1. Summary Overview', description: 'High-level avian metrics, bird of the year, and KPI statistics.', icon: Layers, defaultPublic: true },
  { id: 'map', name: '2. Survey Site Map', description: 'Interactive spatial node locations and species richness overlays.', icon: MapPin, defaultPublic: true },
  { id: 'heatmap', name: '3. Species Detection (Heatmap)', description: 'Hour-by-hour bioacoustic call matrix across all detected taxa.', icon: Grid, defaultPublic: true },
  { id: 'trends', name: '4. Species Activity & Trend Analysis', description: 'Multi-species longitudinal activity trajectories and volume graphs.', icon: LineChart, defaultPublic: true },
  { id: 'diurnal', name: '5. Diurnal Activity Patterns', description: '24-hour daily vocalization rhythms and dawn/dusk peaks.', icon: Clock, defaultPublic: true },
  { id: 'diversity', name: '6. Avian Diversity & Richness Over Time', description: 'Temporal unique species count and richness progression.', icon: BarChart3, defaultPublic: true },
  { id: 'species', name: '7. Species Ecology & Explorer', description: 'Individual taxon call profiles, ecological factors, audio clips, and monthly trends.', icon: Bird, defaultPublic: true },
];

const LANTANA_PAM_TABS: MenuTabDefinition[] = [
  { id: 'summary', name: '1. Summary Overview', description: 'Restoration summary, habitat comparison (LC vs LI), and totals.', icon: Layers, defaultPublic: true },
  { id: 'map', name: '2. Survey Site Map', description: 'Lantana experimental plots and control transect mapping.', icon: MapPin, defaultPublic: true },
  { id: 'heatmap', name: '3. Species Detection (Heatmap)', description: 'Species occurrence frequencies across restoration treatments.', icon: Grid, defaultPublic: true },
  { id: 'richness', name: '4. Avian Species Richness', description: 'Comparative species richness between cleared and invaded plots.', icon: BarChart3, defaultPublic: true },
  { id: 'explorer', name: '5. Species Explorer', description: 'Individual taxon call profiles, ecological factors, and audio clips.', icon: Bird, defaultPublic: true },
  { id: 'indicators', name: '6. Restoration Indicators', description: 'Specialist indicator species tracking forest recovery.', icon: Leaf, defaultPublic: true },
  { id: 'performance', name: '7. System Diagnostics & Hardware', description: 'Recorder file processing logs, expected vs actual files.', icon: Cpu, defaultPublic: false },
];

const LIVE_RECORDER_TABS: MenuTabDefinition[] = [
  { id: 'summary', name: '1. Summary', description: 'Live audio detection count, active streaming nodes, and top species.', icon: Layers, defaultPublic: true },
  { id: 'map', name: '2. Survey Site Map', description: 'Realtime active GPS coordinates and node status map.', icon: MapPin, defaultPublic: true },
  { id: 'accumulation', name: '3. Species Accumulation Curve', description: 'Cumulative taxa discovery curve with daily/weekly/monthly filters.', icon: LineChart, defaultPublic: true },
  { id: 'diurnal', name: '4. Diurnal Activity Pattern', description: '24-hour bar chart and 24-hour radial Nightingale polar clock.', icon: Clock, defaultPublic: true },
  { id: 'live', name: '5. Live Stream Feed', description: 'Realtime incoming classification feed with audio spectrogram player.', icon: Radio, defaultPublic: true },
  { id: 'triage', name: '6. Acoustic Watchdog & Triage', description: 'Curated audio windows with physical DSP discrepancies and missed-call triage.', icon: Activity, defaultPublic: true },
  { id: 'stations', name: '7. Stations & Nodes', description: 'Field recorder hardware telemetry, battery, and heartbeat pings.', icon: Cpu, defaultPublic: true },
  { id: 'species', name: '8. Species Catalog', description: 'Avian photo library, IUCN status, and ecological trait metrics.', icon: Bird, defaultPublic: true },
  { id: 'review', name: '9. Review Queue', description: 'Auditory verification and expert validation workflow.', icon: CheckSquare, defaultPublic: false },
  { id: 'reports', name: '10. Reports & Export', description: 'Formatted CSV detection exports and research summaries.', icon: FileText, defaultPublic: false },
];

export default function PublicVisibilityAdminPage() {
  const { 
    currentRole, 
    currentUser, 
    visibilitySettings, 
    updateVisibilitySetting, 
    updateMenuVisibility,
    isTabVisibleForPublic,
    canManageProject
  } = useRole();

  const [selectedDashboardType, setSelectedDashboardType] = useState<DashboardType>('commonPam');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('ALL');
  const [selectedSiteId, setSelectedSiteId] = useState<string>('ALL');

  const [projectsList, setProjectsList] = useState<any[]>([]);
  const [sitesList, setSitesList] = useState<any[]>([]);
  const [saveToast, setSaveToast] = useState(false);
  const [isNavHovered, setIsNavHovered] = useState(false);
  const [isNavPinned, setIsNavPinned] = useState(false);
  const navHoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleNavMouseEnter = () => {
    if (navHoverTimeoutRef.current) {
      clearTimeout(navHoverTimeoutRef.current);
      navHoverTimeoutRef.current = null;
    }
    setIsNavHovered(true);
  };

  const handleNavMouseLeave = () => {
    if (navHoverTimeoutRef.current) {
      clearTimeout(navHoverTimeoutRef.current);
    }
    navHoverTimeoutRef.current = setTimeout(() => {
      setIsNavHovered(false);
    }, 120);
  };

  // Load projects and sites from DB
  useEffect(() => {
    async function loadData() {
      try {
        const [{ data: projs }, { data: sitesData }, { data: lantanaSites }] = await Promise.all([
          supabase.from('projects').select('*').order('name'),
          supabase.from('sites').select('*').order('name'),
          supabase.from('lantana_sites').select('*').order('site_name')
        ]);

        let pList = projs || [];
        let sList = sitesData || [];
        let lList = (lantanaSites || []).map((ls: any) => ({
          id: ls.id,
          name: ls.site_name,
          project_id: ls.project_id || 'lantana_project',
          source: 'Lantana'
        }));

        // Role-based filtering
        if (currentRole === 'Project Manager') {
          pList = pList.filter((p: any) => canManageProject(p.id) || canManageProject(p.name));
          const allowedProjIds = new Set(pList.map((p: any) => p.id));
          sList = sList.filter((s: any) => allowedProjIds.has(s.project_id) || canManageProject(s.project_id));
          if (!canManageProject('tst_lantana') && !canManageProject('lantana_project')) {
            lList = [];
          }
          // Auto-select the first dashboard type that this Project Manager actually owns
          const hasCommon = pList.some((p: any) => !p.project_type || p.project_type === 'PAM');
          const hasLantana = pList.some((p: any) => p.project_type === 'Lantana') || canManageProject('tst_lantana');
          const hasLive = pList.some((p: any) => p.project_type === 'Live') || canManageProject('test');
          if (!hasCommon) {
            if (hasLantana) setSelectedDashboardType('lantanaPam');
            else if (hasLive) setSelectedDashboardType('liveRecorder');
          }
        }

        setProjectsList(pList);
        setSitesList([...sList, ...lList]);
      } catch (e) {
        console.error('Failed to load projects/sites for visibility manager:', e);
      }
    }
    loadData();
  }, [currentRole, currentUser]);

  // Filter projects by active dashboard type
  const availableProjects = useMemo(() => {
    if (selectedDashboardType === 'commonPam') {
      return projectsList.filter((p: any) => !p.project_type || p.project_type === 'PAM');
    } else if (selectedDashboardType === 'lantanaPam') {
      return projectsList.filter((p: any) => p.project_type === 'Lantana');
    } else {
      return projectsList.filter((p: any) => p.project_type === 'Live');
    }
  }, [projectsList, selectedDashboardType]);

  const canManageCommonType = currentRole === 'Admin' || projectsList.some((p: any) => !p.project_type || p.project_type === 'PAM') || canManageProject('nilgiri');
  const canManageLantanaType = currentRole === 'Admin' || projectsList.some((p: any) => p.project_type === 'Lantana') || canManageProject('tst_lantana');
  const canManageLiveType = currentRole === 'Admin' || projectsList.some((p: any) => p.project_type === 'Live') || canManageProject('test');

  // Filter sites by selected project
  const availableSites = useMemo(() => {
    if (selectedProjectId === 'ALL') {
      const allowedProjIds = new Set(availableProjects.map((p: any) => p.id));
      return sitesList.filter((s: any) => allowedProjIds.has(s.project_id));
    }
    return sitesList.filter((s: any) => s.project_id === selectedProjectId);
  }, [sitesList, selectedProjectId, availableProjects]);

  // Unique survey site groups (deduplicated by site name to prevent repetitive entries)
  const uniqueSites = useMemo(() => {
    const siteMap = new Map<string, { siteName: string; count: number }>();
    availableSites.forEach((s: any) => {
      const name = String(s.name || s.site_name || '').trim();
      if (!name) return;
      if (!siteMap.has(name)) {
        siteMap.set(name, { siteName: name, count: 1 });
      } else {
        const item = siteMap.get(name)!;
        item.count += 1;
      }
    });
    return Array.from(siteMap.values()).sort((a, b) => a.siteName.localeCompare(b.siteName));
  }, [availableSites]);

  // Reset project selection when dashboard type changes
  useEffect(() => {
    setSelectedProjectId('ALL');
    setSelectedSiteId('ALL');
  }, [selectedDashboardType]);

  const scopeKey = useMemo(() => {
    if (selectedProjectId === 'ALL' && selectedSiteId === 'ALL') return 'ALL';
    if (selectedSiteId !== 'ALL') return `${selectedProjectId}:${selectedSiteId}`;
    return selectedProjectId;
  }, [selectedProjectId, selectedSiteId]);

  const activeTabsList = useMemo(() => {
    if (selectedDashboardType === 'commonPam') return COMMON_PAM_TABS;
    if (selectedDashboardType === 'lantanaPam') return LANTANA_PAM_TABS;
    return LIVE_RECORDER_TABS;
  }, [selectedDashboardType]);

  const handleToggleTab = (tabId: string, currentVal: boolean) => {
    updateMenuVisibility(selectedDashboardType, tabId, !currentVal, scopeKey);
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2000);
  };

  const handleEnableAll = () => {
    activeTabsList.forEach(tab => {
      updateMenuVisibility(selectedDashboardType, tab.id, true, scopeKey);
    });
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2000);
  };

  const handleDisableNonEssential = () => {
    activeTabsList.forEach(tab => {
      const isEssential = ['summary', 'map', 'species', 'diurnal'].includes(tab.id);
      updateMenuVisibility(selectedDashboardType, tab.id, isEssential, scopeKey);
    });
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2000);
  };

  if (currentRole !== 'Admin' && currentRole !== 'Project Manager') {
    return (
      <div className="space-y-6 pb-16 font-sans">
        <AdminNavTabs />
        <div className="p-10 rounded-2xl bg-white border border-[#dde1dc] text-center space-y-4 max-w-lg mx-auto shadow-xs mt-8">
          <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold font-serif text-[#1a1f1c]">Access Restricted</h2>
          <p className="text-xs text-[#5a635d] leading-relaxed">
            Public visibility and access controls are restricted to Administrators and Project Managers. You are currently logged in as <strong className="text-[#1f4d3a]">{currentRole}</strong>.
          </p>
        </div>
      </div>
    );
  }

  const dashboardTypeItems = useMemo(() => [
    ...(canManageCommonType ? [{
      id: 'commonPam' as DashboardType,
      label: 'Common PAM Dashboard',
      subtitle: 'Standard bioacoustic transects',
      icon: Database,
    }] : []),
    ...(canManageLantanaType ? [{
      id: 'lantanaPam' as DashboardType,
      label: 'Lantana PAM Dashboard',
      subtitle: 'Restoration & indicator metrics',
      icon: Leaf,
    }] : []),
    ...(canManageLiveType ? [{
      id: 'liveRecorder' as DashboardType,
      label: 'Live Recorder Dashboard',
      subtitle: 'Realtime streaming field nodes',
      icon: Radio,
    }] : []),
  ], [canManageCommonType, canManageLantanaType, canManageLiveType]);

  return (
    <div className="space-y-5 pb-16 font-sans">
      {/* Header Banner - Compact & Clean */}
      <div className="px-5 py-4 rounded-xl bg-white border border-[#dde1dc] flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#f0f7f3] border border-[#dde1dc] text-[#1f4d3a] font-mono font-bold text-[10px]">
            <Globe className="w-3 h-3" />
            <span>PUBLIC ACCESS GOVERNANCE</span>
          </div>
          <h1 className="text-lg md:text-xl font-serif font-bold tracking-tight text-[#1a1f1c]">
            Public Visibility &amp; Permissions Console
          </h1>
          <p className="text-[#5a635d] text-xs max-w-3xl leading-relaxed">
            Choose what public visitors and guests are allowed to see across all project and site dashboards.
          </p>
        </div>

        {saveToast && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2 animate-in fade-in shrink-0">
            <Check className="w-4 h-4 text-emerald-600" />
            <span>Permissions Saved!</span>
          </div>
        )}
      </div>

      {/* Mobile Horizontal Selector (< lg) */}
      <div className="lg:hidden flex border-b border-[#dde1dc] gap-2 overflow-x-auto text-xs font-medium pb-2 scrollbar-none">
        {dashboardTypeItems.map((item) => {
          const Icon = item.icon;
          const isActive = selectedDashboardType === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setSelectedDashboardType(item.id)}
              className={`pb-2.5 px-3.5 flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
                isActive
                  ? 'border-[#1f4d3a] text-[#1f4d3a] font-semibold'
                  : 'border-transparent text-[#5a635d] hover:text-[#1a1f1c]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Workspace: Left Supabase-Style Hover-Expandable Rail + Right Content */}
      <div className="flex items-start gap-6 relative min-h-[600px]">
        {/* Left Side Supabase-Style Hover-Expandable Rail */}
        <aside
          className={`hidden lg:block shrink-0 sticky top-20 transition-all duration-200 ${
            isNavPinned ? 'w-64 z-30' : isNavHovered ? 'w-16 z-50' : 'w-16 z-30'
          }`}
        >
          <div
            onMouseEnter={handleNavMouseEnter}
            onMouseLeave={handleNavMouseLeave}
            className={`bg-[#ffffff] border border-[#dde1dc] p-2 transition-all duration-200 ease-out flex flex-col gap-1.5 ${
              isNavPinned
                ? 'w-64 shadow-xs'
                : isNavHovered
                ? 'absolute left-0 top-0 w-64 shadow-2xl z-50 bg-white border border-[#dde1dc]'
                : 'w-16 shadow-xs overflow-hidden'
            }`}
          >
            {/* Header / Pin Button */}
            <div className="flex items-center justify-between px-2 h-9 mb-1 border-b border-[#dde1dc]/60 min-h-[36px]">
              <div
                className={`text-[10px] font-mono font-bold uppercase tracking-wider text-[#5a635d] transition-all duration-200 overflow-hidden ${
                  isNavHovered || isNavPinned ? 'opacity-100 max-w-[120px]' : 'opacity-0 max-w-0 pointer-events-none'
                }`}
              >
                Dashboard Scope
              </div>
              <button
                type="button"
                onClick={() => setIsNavPinned(!isNavPinned)}
                className={`p-1.5 rounded-lg text-[#5a635d] hover:text-[#1f4d3a] hover:bg-[#f5f6f4] transition ${
                  isNavHovered || isNavPinned ? 'ml-auto' : 'mx-auto'
                }`}
                title={isNavPinned ? 'Unpin menu (auto-collapse on mouse leave)' : 'Pin menu open'}
              >
                {isNavPinned ? (
                  <PanelLeftClose className="w-4 h-4 text-[#1f4d3a]" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </button>
            </div>

            {/* Nav Items */}
            {dashboardTypeItems.map((item) => {
              const Icon = item.icon;
              const isActive = selectedDashboardType === item.id;
              const isExpanded = isNavHovered || isNavPinned;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedDashboardType(item.id)}
                  title={!isExpanded ? `${item.label} — ${item.subtitle}` : undefined}
                  className={`group relative flex items-center rounded-xl transition-colors font-medium text-xs min-h-[44px] w-full overflow-hidden ${
                    isActive
                      ? 'bg-[#1f4d3a] text-white shadow-2xs font-semibold'
                      : 'text-[#5a635d] hover:text-[#1a1f1c] hover:bg-[#f5f6f4]'
                  }`}
                >
                  <div className="w-10 h-10 flex items-center justify-center shrink-0">
                    <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-[#5a635d] group-hover:text-[#1f4d3a]'}`} />
                  </div>
                  
                  <div
                    className={`transition-all duration-200 overflow-hidden flex-1 text-left ${
                      isExpanded ? 'opacity-100 max-w-[180px] pr-2' : 'opacity-0 max-w-0 pointer-events-none'
                    }`}
                  >
                    <div className="flex flex-col text-left overflow-hidden min-w-0">
                      <span className="whitespace-nowrap truncate font-sans text-xs">
                        {item.label}
                      </span>
                      <span className={`text-[10px] whitespace-nowrap truncate ${
                        isActive ? 'text-white/70' : 'text-[#8a948e]'
                      }`}>
                        {item.subtitle}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Side Content Container */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Top Console Switcher: Located directly above the content */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <AdminNavTabs compact />
          </div>

      {/* ─── 2. SCOPE FILTERS (PROJECT & SITE) ────────────────────────────────── */}
      <div className="p-5 bg-white border border-[#dde1dc] rounded-2xl shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-[#dde1dc] pb-3">
          <div className="text-xs font-mono font-bold uppercase tracking-wider text-[#5a635d]">
            2. Scope Settings:
          </div>
          <span className="text-[11px] font-mono text-[#5a635d]">
            Targeting: <strong className="text-[#1f4d3a]">{scopeKey === 'ALL' ? 'Global Default' : scopeKey}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="font-semibold text-xs text-[#1a1f1c] block mb-1.5">Project Scope</label>
            <select
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                setSelectedSiteId('ALL');
              }}
              className="w-full bg-[#fafbfa] border border-[#dde1dc] rounded-xl px-3.5 py-2.5 text-xs text-[#1a1f1c] font-medium focus:outline-none focus:border-[#1f4d3a]"
            >
              <option value="ALL">All {selectedDashboardType === 'commonPam' ? 'Common PAM' : selectedDashboardType === 'lantanaPam' ? 'Lantana' : 'Live'} Projects (Default)</option>
              {availableProjects.map((p: any) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-semibold text-xs text-[#1a1f1c] block mb-1.5">Site / Station Scope</label>
            <select
              value={selectedSiteId}
              onChange={(e) => setSelectedSiteId(e.target.value)}
              className="w-full bg-[#fafbfa] border border-[#dde1dc] rounded-xl px-3.5 py-2.5 text-xs text-[#1a1f1c] font-medium focus:outline-none focus:border-[#1f4d3a]"
            >
              <option value="ALL">All Sites in Project (Default)</option>
              {uniqueSites.map((s) => (
                <option key={s.siteName} value={s.siteName}>
                  {s.siteName} {s.count > 1 ? `(${s.count} Recorders)` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* ─── 3. DEDICATED DASHBOARD MENU TOGGLE SWITCH LIST ───────────────────── */}
      <div className="p-6 bg-white border border-[#dde1dc] rounded-2xl shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#dde1dc] pb-4">
          <div>
            <h2 className="text-base font-bold font-serif text-[#1a1f1c] flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#1f4d3a]" />
              <span>
                {selectedDashboardType === 'commonPam' ? 'Common PAM Dashboard Menu' : selectedDashboardType === 'lantanaPam' ? 'Lantana PAM Dashboard Menu' : 'Live Recorder Dashboard Menu'}
              </span>
            </h2>
            <p className="text-xs text-[#5a635d] mt-0.5">
              Toggle items ON or OFF to show or hide them from the public dashboard sidebar and views.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleEnableAll}
              className="px-3 py-1.5 rounded-lg border border-[#dde1dc] text-[#1f4d3a] hover:bg-[#f0f7f3] text-xs font-semibold cursor-pointer transition-colors"
            >
              Enable All Tabs
            </button>
            <button
              type="button"
              onClick={handleDisableNonEssential}
              className="px-3 py-1.5 rounded-lg border border-[#dde1dc] text-[#5a635d] hover:bg-[#fafbfa] text-xs font-semibold cursor-pointer transition-colors"
            >
              Essential Only
            </button>
          </div>
        </div>

        {/* The Toggle Switch List */}
        <div className="divide-y divide-[#dde1dc]/60">
          {activeTabsList.map((tab, idx) => {
            const Icon = tab.icon;
            const isVisible = isTabVisibleForPublic(selectedDashboardType, tab.id, scopeKey);

            return (
              <div
                key={tab.id}
                className="py-4 flex items-center justify-between gap-4 hover:bg-[#f0f7f3]/40 px-2 rounded-xl transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                    isVisible ? 'bg-[#eaf2ed] text-[#1f4d3a]' : 'bg-slate-100 text-slate-400'
                  }`}>
                    <Icon className="w-4 h-4" />
                  </div>

                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#1a1f1c]">{tab.name}</span>
                      <span className={`text-[10px] font-mono px-2 py-0.2 rounded-md font-bold uppercase ${
                        isVisible
                          ? 'bg-[#eaf2ed] text-[#1f4d3a] border border-[#dde1dc]'
                          : 'bg-rose-50 text-rose-700 border border-rose-100'
                      }`}>
                        {isVisible ? 'Publicly Visible' : 'Hidden from Public'}
                      </span>
                    </div>
                    <p className="text-xs text-[#5a635d] leading-relaxed">{tab.description}</p>
                  </div>
                </div>

                {/* Interactive Toggle Switch */}
                <div className="shrink-0">
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isVisible}
                      onChange={() => handleToggleTab(tab.id, isVisible)}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1f4d3a]"></div>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ─── 4. ADDITIONAL GLOBAL TELEMETRY & PRIVACY SAFEGUARDS ───────────────── */}
      <div className="p-6 bg-white border border-[#dde1dc] rounded-2xl shadow-xs space-y-4">
        <div className="border-b border-[#dde1dc] pb-3">
          <h2 className="text-base font-bold font-serif text-[#1a1f1c] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1f4d3a]" />
            <span>Sensitive Telemetry &amp; Data Safeguards (Global)</span>
          </h2>
          <p className="text-xs text-[#5a635d] mt-0.5">
            Fine-grained access controls for exact GPS coordinates, raw audio downloads, and report generation.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-xl border border-[#dde1dc] bg-[#fafbfa] flex items-center justify-between gap-3">
            <div>
              <strong className="text-[#1a1f1c] text-xs block">Allow Public CSV &amp; PDF Report Exports</strong>
              <p className="text-[#5a635d] text-[11px] mt-0.5">Allow unauthenticated guests to download full species CSV reports.</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={visibilitySettings.allowPublicReports}
                onChange={(e) => updateVisibilitySetting('allowPublicReports', e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1f4d3a]"></div>
            </label>
          </div>

          <div className="p-4 rounded-xl border border-[#dde1dc] bg-[#fafbfa] flex items-center justify-between gap-3">
            <div>
              <strong className="text-[#1a1f1c] text-xs block">Show Exact GPS Coordinates on Public Maps</strong>
              <p className="text-[#5a635d] text-[11px] mt-0.5">Disable to protect sensitive endangered nesting sites.</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={visibilitySettings.showExactGPSCoordinates}
                onChange={(e) => updateVisibilitySetting('showExactGPSCoordinates', e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1f4d3a]"></div>
            </label>
          </div>

          <div className="p-4 rounded-xl border border-[#dde1dc] bg-[#fafbfa] flex items-center justify-between gap-3">
            <div>
              <strong className="text-[#1a1f1c] text-xs block">Allow Bioacoustic Audio Playback &amp; WAV Downloads</strong>
              <p className="text-[#5a635d] text-[11px] mt-0.5">Permit public playback of recorded bird vocalizations.</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={visibilitySettings.allowAudioDownloads}
                onChange={(e) => updateVisibilitySetting('allowAudioDownloads', e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1f4d3a]"></div>
            </label>
          </div>

          <div className="p-4 rounded-xl border border-[#dde1dc] bg-[#fafbfa] flex items-center justify-between gap-3">
            <div>
              <strong className="text-[#1a1f1c] text-xs block">Display Raw Hardware Telemetry &amp; Node Battery</strong>
              <p className="text-[#5a635d] text-[11px] mt-0.5">Show station battery voltage and disk storage on public node cards.</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={visibilitySettings.showTelemetryMetrics}
                onChange={(e) => updateVisibilitySetting('showTelemetryMetrics', e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1f4d3a]"></div>
            </label>
          </div>
        </div>
      </div>
        </div>
      </div>
    </div>
  );
}
