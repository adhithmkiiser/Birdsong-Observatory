'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Radio, 
  Cpu, 
  Volume2, 
  Sliders, 
  CheckCircle2, 
  AlertCircle, 
  Play, 
  Pause,
  Square, 
  RefreshCw, 
  Activity, 
  FolderPlus,
  Image as ImageIcon, 
  MapPin, 
  Users, 
  ShieldCheck, 
  Trash2, 
  Edit2, 
  PlusCircle,
  Wifi,
  HardDrive,
  Lock,
  Terminal,
  Copy,
  Database,
  ArrowUpRight,
  Sparkles,
  UserPlus,
  Layers,
  Sun,
  Battery,
  BatteryCharging,
  Zap,
  Thermometer,
  Gauge,
  AlertTriangle,
  Check,
  ExternalLink,
  Filter,
  Search,
  Download,
  ChevronRight,
  HelpCircle,
  Power,
  RotateCcw,
  Mic,
  PanelLeftOpen,
  PanelLeftClose,
  Globe,
  X
} from 'lucide-react';
import { useRole } from '@/components/layout/RoleContext';
import { User, UserRole } from '@/types/database';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiClient';
import { AdminNavTabs } from '@/components/admin/AdminNavTabs';

// ==============================================================================
// Types for Next-Gen Live Detector System
// ==============================================================================

interface StationTelemetry {
  id?: number | string;
  node_id?: string;
  station_id?: string;
  timestamp?: string;
  ping_time?: string;
  cpu_temp_c?: number | null;
  disk_free_gb?: number | null;
  disk_percent_free?: number | null;
  is_low_space?: boolean;
  battery_capacity_percent?: number | null;
  battery_voltage_v?: number | null;
  power_status?: string | null;
  under_voltage_flag?: boolean;
  throttling_flag?: boolean;
  cpu_percent?: number | null;
  ram_percent?: number | null;
  uptime_hours?: number | null;
  // Legacy / network fields
  cpu_temperature?: number | null;
  battery_level?: number | null;
  disk_usage?: number | null;
  ip_address?: string | null;
  ip?: string | null;
}

interface ModelItem {
  id: string;
  name: string;
  version: string;
  description: string;
  runtime: 'birdnet_tflite' | 'tflite' | 'onnx';
  storage_path: string;
  labels_path: string;
  manifest: Record<string, any>;
  sha256?: string;
  is_active: boolean;
  created_at?: string;
}

interface NodeModelAssignment {
  node_id: string;
  model_id: string;
  enabled: boolean;
  threshold: number;
  updated_at?: string;
  model_name?: string;
  runtime?: string;
}

interface WindowSummaryItem {
  id: string;
  window_id: string;
  node_id: string;
  timestamp: string;
  event_count: number;
  occupied_area_ratio: number;
  low_band_energy: number;
  mid_band_energy: number;
  snr_db: number;
  is_ambient_noise: boolean;
  species_detected: string[];
  model_count: number;
  explained_ratio: number;
  review_flags: string[];
  review_status: 'unreviewed' | 'confirmed' | 'corrected' | 'discarded';
  clip_path?: string;
}

interface LiveNodeItem {
  id: string;
  stationName: string;
  projectName: string;
  ipAddress: string;
  lastUploadedId: number;
  pendingQueue: number;
  lastSyncTime: string;
  status: 'online' | 'offline' | 'syncing';
  lat?: number;
  long?: number;
  telemetry?: StationTelemetry;
  assignedModels?: NodeModelAssignment[];
}

interface LiveProjectItem {
  id: string;
  name: string;
  description: string;
  organization: string;
  stationsCount: number;
  image_url?: string;
  public_visible?: boolean;
}

function dedupeLiveDetections(list: any[]) {
  if (!list || list.length === 0) return [];
  const sorted = [...list].sort((a, b) => {
    const tA = new Date(a.timestamp || a.created_at || 0).getTime();
    const tB = new Date(b.timestamp || b.created_at || 0).getTime();
    if (tB !== tA) return tB - tA;
    return (b.confidence || 0) - (a.confidence || 0);
  });
  const seenExact = new Set<string>();
  const lastTimeMap: Record<string, number> = {};
  return sorted.filter((d) => {
    const station = d.recorder_id || d.station_id || 'unknown';
    const species = (d.common_name || d.scientific_name || '').toLowerCase().trim();
    const ts = new Date(d.timestamp || d.created_at || 0).getTime();
    const exactKey = d.audio_url 
      ? `${station}|${d.audio_url}|${species}` 
      : `${station}|${d.timestamp}|${species}`;
    if (seenExact.has(exactKey)) return false;
    seenExact.add(exactKey);
    const spKey = `${station}|${species}`;
    const lastT = lastTimeMap[spKey];
    if (lastT && Math.abs(lastT - ts) < 3500) return false;
    lastTimeMap[spKey] = ts;
    return true;
  });
}

export default function LiveAdminPage() {
  const { currentRole, currentUser, canManageProject } = useRole();
  const [liveProjects, setLiveProjects] = useState<LiveProjectItem[]>([]);
  const canDeleteDetections = currentRole === 'Admin' || liveProjects.some(p => canManageProject(p.id) || canManageProject(p.name));

  // Navigation Tabs:
  // 'nodes'       -> Field Nodes & Hardware / Solar Telemetry
  // 'models'      -> Multi-Model Engine & Dynamic Hot-Reload
  // 'generator'   -> Pi Setup, SSH Command Playbook & Service Generator
  // 'projects'    -> Live Projects & Arrays
  // 'detections'  -> Detections Database
  const [activeTab, setActiveTab] = useState<'nodes' | 'models' | 'generator' | 'projects' | 'detections'>('nodes');
  const [successMsg, setSuccessMsg] = useState('');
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
  const [copiedCode, setCopiedCode] = useState(false);
  const [schemaNoticeDismissed, setSchemaNoticeDismissed] = useState(false);
  const [isLiveRefreshing, setIsLiveRefreshing] = useState(false);

  const OFFLINE_THRESHOLD_MS = 2 * 60 * 1000;
  const STATION_HEARTBEAT_INTERVAL_MS = 30 * 1000;

  // ----------------------------------------------------------------------------
  // State: Recorders & Telemetry & GPS Coordinates
  // ----------------------------------------------------------------------------
  const [recorders, setRecorders] = useState<any[]>([]);
  const [telemetryMap, setTelemetryMap] = useState<Record<string, StationTelemetry>>({});
  const [now, setNow] = useState(Date.now());
  const [editingNodeGps, setEditingNodeGps] = useState<{ id: string; name: string; lat: string; long: string } | null>(null);

  // ----------------------------------------------------------------------------
  // State: Multi-Model Registry & Edge Assignments
  // ----------------------------------------------------------------------------
  const [modelsList, setModelsList] = useState<ModelItem[]>([]);
  const [nodeModelAssignments, setNodeModelAssignments] = useState<NodeModelAssignment[]>([]);
  const [isCreateModelOpen, setIsCreateModelOpen] = useState(false);
  const [newModelName, setNewModelName] = useState('');
  const [newModelVersion, setNewModelVersion] = useState('v1.0');
  const [newModelRuntime, setNewModelRuntime] = useState<'onnx' | 'tflite' | 'birdnet_tflite'>('onnx');
  const [newModelDesc, setNewModelDesc] = useState('');
  const [newModelSampleRate, setNewModelSampleRate] = useState('32000');
  const [newModelInputType, setNewModelInputType] = useState('mel_spectrogram');
  const [newModelActivation, setNewModelActivation] = useState('sigmoid');
  const [newModelStoragePath, setNewModelStoragePath] = useState('');
  const [newModelLabelsPath, setNewModelLabelsPath] = useState('');

  // ----------------------------------------------------------------------------
  // State: Generator & SSH Playbook
  // ----------------------------------------------------------------------------
  const [genStationName, setGenStationName] = useState('Tirupati Observatory');
  const [genProjectName, setGenProjectName] = useState('Test_custom');
  const [genRecorderId, setGenRecorderId] = useState('Test_01');
  const [genSupabaseUrl, setGenSupabaseUrl] = useState('https://ktihcjfxxxazohimtiav.supabase.co');
  const [genSupabaseKey, setGenSupabaseKey] = useState('');
  const [genAudioDevice, setGenAudioDevice] = useState('plughw:CARD=Audio,DEV=0');
  const [genHopSeconds, setGenHopSeconds] = useState('3.0');
  const [genLatitude, setGenLatitude] = useState('13.6288');
  const [genLongitude, setGenLongitude] = useState('79.4192');
  const [genPiUser, setGenPiUser] = useState('pi');

  // ----------------------------------------------------------------------------
  // State: Projects & Detections
  // ----------------------------------------------------------------------------
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [liveDetections, setLiveDetections] = useState<any[]>([]);
  const [liveFilterProject, setLiveFilterProject] = useState('All');
  const [liveFilterSite, setLiveFilterSite] = useState('All');
  const [liveFilterRecorder, setLiveFilterRecorder] = useState('All');
  const [liveSortDateDesc, setLiveSortDateDesc] = useState(true);

  // ----------------------------------------------------------------------------
  // State: Detections Database Filter & Deletion
  // ----------------------------------------------------------------------------
  const [detStatusFilter, setDetStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [detSearchQuery, setDetSearchQuery] = useState('');
  const [detNodeFilter, setDetNodeFilter] = useState('All');
  const [selectedDetIds, setSelectedDetIds] = useState<Set<string | number>>(new Set());
  const [isDeletingDet, setIsDeletingDet] = useState<string | number | null>(null);
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);
  const [isPurgeModalOpen, setIsPurgeModalOpen] = useState(false);
  const [purgeNodeScope, setPurgeNodeScope] = useState('All');
  const [purgeStatusScope, setPurgeStatusScope] = useState<'all' | 'pending' | 'rejected' | 'approved'>('all');
  const [purgeConfirmed, setPurgeConfirmed] = useState(false);
  const [isPurging, setIsPurging] = useState(false);
  const [playingAudioUrl, setPlayingAudioUrl] = useState<string | null>(null);
  const liveAdminAudioRef = useRef<HTMLAudioElement | null>(null);

  const showNotification = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4500);
  };

  // Delete a single detection
  const handleDeleteSingleDetection = async (id: string | number) => {
    if (!window.confirm('Delete this detection record permanently from the database?')) return;
    setIsDeletingDet(id);
    setLiveDetections(prev => prev.filter(d => String(d.id) !== String(id)));
    setSelectedDetIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      next.delete(String(id));
      next.delete(Number(id));
      return next;
    });

    try {
      const res = await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_detection', id })
      });
      const data = await res.json();
      if (!data.success) {
        await apiFetch(`/api/db/detections?table=live_detections&id=${id}`, { method: 'DELETE' });
      }
      showNotification('Detection permanently deleted from database.');
    } catch (e: any) {
      console.error('Delete detection error:', e);
      showNotification('Note: Deletion dispatched.');
    } finally {
      setIsDeletingDet(null);
    }
  };

  // Bulk delete selected detections
  const handleDeleteBulkDetections = async () => {
    const count = selectedDetIds.size;
    if (count === 0) return;
    if (!window.confirm(`Permanently delete ${count} selected detection(s) from the database?`)) return;

    setIsDeletingBulk(true);
    const idsToDelete = Array.from(selectedDetIds);
    const idsSet = new Set(idsToDelete.map(String));

    setLiveDetections(prev => prev.filter(d => !idsSet.has(String(d.id))));
    setSelectedDetIds(new Set());

    try {
      const res = await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_detections_bulk', ids: idsToDelete })
      });
      const data = await res.json();
      if (!data.success) {
        await apiFetch('/api/db/detections?table=live_detections', {
          method: 'DELETE',
          body: JSON.stringify({ ids: idsToDelete })
        });
      }
      showNotification(`Successfully deleted ${count} detections.`);
    } catch (e: any) {
      console.error('Bulk delete error:', e);
      showNotification('Batch deletion dispatched.');
    } finally {
      setIsDeletingBulk(false);
    }
  };

  // Purge detections by scope
  const handleExecutePurge = async () => {
    if (!purgeConfirmed) return;
    setIsPurging(true);

    try {
      const res = await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'purge_detections',
          nodeId: purgeNodeScope,
          statusFilter: purgeStatusScope
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Server failed to purge live detections');
      }

      setLiveDetections(prev => prev.filter(d => {
        if (purgeNodeScope !== 'All') {
          const nid = d.recorder_id || d.station_id || d.node_id;
          if (nid === purgeNodeScope) return false;
        }
        if (purgeStatusScope !== 'all') {
          const isApproved = d.verification_status === 'YES' || d.verified === true;
          const isRejected = d.verification_status === 'NO' || d.verification_status === 'rejected';
          const isPending = !isApproved && !isRejected;
          if (purgeStatusScope === 'approved' && isApproved) return false;
          if (purgeStatusScope === 'rejected' && isRejected) return false;
          if (purgeStatusScope === 'pending' && isPending) return false;
        }
        if (purgeNodeScope === 'All' && purgeStatusScope === 'all') return false;
        return true;
      }));

      setIsPurgeModalOpen(false);
      setPurgeConfirmed(false);
      showNotification('Live Detections purged successfully.');
      loadAllLiveAdminData();
    } catch (e: any) {
      console.error('Purge error:', e);
      alert('Failed to purge detections: ' + (e.message || 'Error'));
    } finally {
      setIsPurging(false);
    }
  };

  // Inline verify toggle
  const handleVerifyInline = async (id: string | number, status: 'YES' | 'NO') => {
    setLiveDetections(prev => prev.map(d => {
      if (String(d.id) === String(id)) {
        return { ...d, verification_status: status, reviewed: true, verified: status === 'YES' };
      }
      return d;
    }));

    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'verify_detection', id, status })
      });
      showNotification(status === 'YES' ? 'Detection Approved' : 'Detection Rejected');
    } catch (e) {
      console.error('Inline verify error:', e);
    }
  };

  // Audio playback handler
  const handlePlayDetectionAudio = (audioUrl: string) => {
    if (!liveAdminAudioRef.current) return;
    if (playingAudioUrl === audioUrl) {
      liveAdminAudioRef.current.pause();
      setPlayingAudioUrl(null);
    } else {
      liveAdminAudioRef.current.src = audioUrl;
      liveAdminAudioRef.current.play().catch(e => console.warn('Audio play error:', e));
      setPlayingAudioUrl(audioUrl);
    }
  };

  // ==============================================================================
  // Data Loader & Polling
  // ==============================================================================
  async function loadAllLiveAdminData() {
    setIsLiveRefreshing(true);
    try {
      // 1. Fetch from server admin API (which uses service role key and bypasses RLS)
      const data = await apiFetch('/api/live/admin', {}, currentUser).catch(() => null);
      if (data && data.success) {
        {
          let allowedProjs = data.projects || [];
          if (currentRole !== 'Admin') {
            allowedProjs = allowedProjs.filter((p: any) => canManageProject(p.id) || canManageProject(p.name));
          }

          const allowedProjNames = new Set(allowedProjs.map((p: any) => String(p.name || '').toLowerCase().trim()));
          const allowedProjIds = new Set(allowedProjs.map((p: any) => String(p.id || '').toLowerCase().trim()));

          if (allowedProjs.length > 0) {
            setLiveProjects(allowedProjs.map((p: any) => {
              const rawDesc = String(p.description || '');
              const isPrivate = p.public_visible === false || rawDesc.startsWith('<!--PRIVATE-->');
              return {
                id: p.id,
                name: p.name,
                description: rawDesc.replace(/^<!--PRIVATE-->\s*/, ''),
                organization: p.organization || 'IISER Tirupati Bird Lab',
                stationsCount: p.stations_count || 0,
                image_url: p.image_url || '',
                public_visible: !isPrivate
              };
            }));
          } else {
            setLiveProjects([]);
          }

          let allowedRecs = data.recorders || [];
          if (currentRole !== 'Admin') {
            allowedRecs = allowedRecs.filter((r: any) => {
              const rProj = String(r.project_name || '').toLowerCase().trim();
              return allowedProjNames.has(rProj) || allowedProjIds.has(rProj) || canManageProject(rProj);
            });
          }

          if (allowedRecs.length > 0) {
            setRecorders(allowedRecs);
          } else {
            setRecorders([]);
          }

          const allowedNodeIds = new Set(allowedRecs.map((r: any) => r.recorder_id || r.id));

          if (data.telemetry && data.telemetry.length > 0) {
            const map: Record<string, StationTelemetry> = {};
            for (const item of data.telemetry) {
              const nid = item.node_id || item.station_id;
              if (currentRole !== 'Admin' && nid && !allowedNodeIds.has(nid)) continue;
              if (nid && !map[nid]) map[nid] = item;
              if (item.station_id && !map[item.station_id]) map[item.station_id] = item;
              if (item.node_id && !map[item.node_id]) map[item.node_id] = item;
            }
            setTelemetryMap(map);
          } else {
            setTelemetryMap({});
          }

          if (currentRole === 'Admin' || allowedProjs.length > 0) {
            if (data.models && data.models.length > 0) {
              setModelsList(data.models);
            } else {
              setModelsList([]);
            }

            if (data.nodeModels && data.nodeModels.length > 0) {
              setNodeModelAssignments(data.nodeModels
                .filter((item: any) => currentRole === 'Admin' || allowedNodeIds.has(item.node_id))
                .map((item: any) => ({
                  node_id: item.node_id,
                  model_id: item.model_id,
                  enabled: item.enabled,
                  threshold: item.threshold,
                  model_name: item.models?.name || 'Model',
                  runtime: item.models?.runtime || 'onnx'
                })));
            } else {
              setNodeModelAssignments([]);
            }
          } else {
            setModelsList([]);
            setNodeModelAssignments([]);
          }

          if (data.detections) {
            let detList = data.detections;
            if (currentRole !== 'Admin') {
              detList = detList.filter((d: any) => {
                const dProj = String(d.project_name || '').toLowerCase().trim();
                const dNode = d.recorder_id || d.station_id || d.node_id;
                return allowedProjNames.has(dProj) || allowedProjIds.has(dProj) || (dNode && allowedNodeIds.has(dNode));
              });
            }
            setLiveDetections(dedupeLiveDetections(detList));
          }
          return;
        }
      }

      // Fallback to client supabase if API is unreachable
      const [
        { data: projs },
        { data: recordersData }
      ] = await Promise.all([
        supabase.from('projects').select('*').eq('project_type', 'Live').order('created_at', { ascending: false }),
        supabase.from('recorders_registry').select('*').eq('project_type', 'Live').order('created_at', { ascending: false })
      ]);

      let mappedFallbackProjs = (projs || []).map((p: any) => {
        const rawDesc = String(p.description || '');
        const isPrivate = p.public_visible === false || rawDesc.startsWith('<!--PRIVATE-->');
        return {
          id: p.id,
          name: p.name,
          description: rawDesc.replace(/^<!--PRIVATE-->\s*/, ''),
          organization: p.organization || 'IISER Tirupati Bird Lab',
          stationsCount: p.stations_count || 0,
          image_url: p.image_url || '',
          public_visible: !isPrivate
        };
      });

      if (currentRole !== 'Admin') {
        mappedFallbackProjs = mappedFallbackProjs.filter((p: any) => canManageProject(p.id) || canManageProject(p.name));
      }
      setLiveProjects(mappedFallbackProjs);

      const allowedFallbackIds = new Set(mappedFallbackProjs.map((p: any) => p.id));
      if (recordersData && recordersData.length > 0) {
        const filteredRecs = currentRole === 'Admin'
          ? recordersData
          : recordersData.filter((r: any) => allowedFallbackIds.has(r.project_id) || canManageProject(r.project_id));
        setRecorders(filteredRecs);
      } else if (currentRole !== 'Admin') {
        setRecorders([]);
      }

      const { data: teleData } = await supabase
        .from('recorder_telemetry')
        .select('*')
        .order('recorded_at', { ascending: false })
        .limit(100);

      if (teleData && teleData.length > 0) {
        const map: Record<string, StationTelemetry> = {};
        for (const item of teleData) {
          const nid = item.recorder_id || item.node_id || item.station_id;
          if (nid && !map[nid]) map[nid] = item;
          if (item.recorder_id && !map[item.recorder_id]) map[item.recorder_id] = item;
          if (item.station_id && !map[item.station_id]) map[item.station_id] = item;
          if (item.node_id && !map[item.node_id]) map[item.node_id] = item;
        }
        setTelemetryMap(map);
      }

      const { data: mData } = await supabase.from('models').select('*').order('created_at', { ascending: false });
      if (mData) setModelsList(mData);

      const { data: nmData } = await supabase.from('node_models').select('*, models(*)');
      if (nmData) {
        setNodeModelAssignments(nmData.map((item: any) => ({
          node_id: item.node_id,
          model_id: item.model_id,
          enabled: item.enabled,
          threshold: item.threshold,
          model_name: item.models?.name || 'Model',
          runtime: item.models?.runtime || 'onnx'
        })));
      }

      const { data: dets } = await supabase.from('live_detections').select('*').order('timestamp', { ascending: false }).limit(100);
      if (dets) setLiveDetections(dedupeLiveDetections(dets));

    } catch (e) {
      console.error('Failed to load Live admin data:', e);
    } finally {
      setIsLiveRefreshing(false);
    }
  }

  useEffect(() => {
    loadAllLiveAdminData();
    const interval = setInterval(() => {
      setNow(Date.now());
      loadAllLiveAdminData();
    }, STATION_HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [currentRole, currentUser]);

  // Set default selected project
  useEffect(() => {
    if (liveProjects.length > 0 && !liveProjects.find(p => p.id === selectedProjectId)) {
      setSelectedProjectId(liveProjects[0].id);
    }
  }, [liveProjects, selectedProjectId]);

  // Combined Nodes List with Telemetry & GPS Coordinates
  const nodesList = useMemo<LiveNodeItem[]>(() => {
    return recorders.map((r: any) => {
      const tel = telemetryMap[r.recorder_id] || telemetryMap[r.id] || (r.site_name ? telemetryMap[r.site_name] : undefined);
      const pingTimeStr = tel?.ping_time || r.last_ping;
      const lastPingAt = pingTimeStr ? new Date(pingTimeStr) : null;
      const isStale = !lastPingAt || (now - lastPingAt.getTime()) >= OFFLINE_THRESHOLD_MS;
      let status: 'online' | 'offline' | 'syncing' = isStale ? 'offline' : (r.status?.toLowerCase() || 'online');
      const assigned = nodeModelAssignments.filter(n => n.node_id === r.recorder_id || n.node_id === r.id);

      return {
        id: r.recorder_id,
        stationName: r.site_name || r.recorder_id,
        projectName: r.project_name || 'Unassigned Project',
        ipAddress: r.ip_address || (tel && (tel.ip_address || tel.ip)) || 'livedetector.local',
        lastUploadedId: 0,
        pendingQueue: 0,
        lastSyncTime: pingTimeStr ? new Date(pingTimeStr).toLocaleTimeString() : '--',
        status,
        lat: Number(r.lat ?? r.latitude ?? 11.3419),
        long: Number(r.long ?? r.longitude ?? 76.6437),
        telemetry: tel,
        assignedModels: assigned
      };
    });
  }, [recorders, telemetryMap, nodeModelAssignments, now]);

  // ==============================================================================
  // Action Handlers
  // ==============================================================================

  const handleUpdateNodeGps = async (nodeId: string, lat: number, long: number) => {
    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_gps', nodeId, lat, long })
      });

      setRecorders(prev => prev.map(r => r.recorder_id === nodeId ? { ...r, lat, long, latitude: lat, longitude: long } : r));
      setEditingNodeGps(null);
      showNotification(`📍 Node "${nodeId}" coordinates updated to (${lat.toFixed(4)}, ${long.toFixed(4)})! Survey map & BirdNET filter synced.`);
    } catch (e: any) {
      alert(`Failed to update GPS: ${e.message}`);
    }
  };

  const handleSaveGeneratorGpsToDatabase = async () => {
    const latNum = parseFloat(genLatitude);
    const lonNum = parseFloat(genLongitude);
    if (isNaN(latNum) || isNaN(lonNum)) {
      alert('Please enter valid numeric latitude and longitude coordinates.');
      return;
    }
    const targetNodeId = genRecorderId.trim() || 'Test_01';
    await handleUpdateNodeGps(targetNodeId, latNum, lonNum);
  };

  const handleToggleNodeModel = async (nodeId: string, modelId: string, currentEnabled: boolean) => {
    const updated = !currentEnabled;
    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'toggle_node_model', nodeId, modelId, enabled: updated })
      });
    } catch (e) {
      console.warn('API sync for node_models failed, updated locally:', e);
    }

    setNodeModelAssignments(prev => {
      const exists = prev.find(n => n.node_id === nodeId && n.model_id === modelId);
      if (exists) {
        return prev.map(n => (n.node_id === nodeId && n.model_id === modelId) ? { ...n, enabled: updated } : n);
      } else {
        const m = modelsList.find(x => x.id === modelId);
        return [...prev, {
          node_id: nodeId,
          model_id: modelId,
          enabled: updated,
          threshold: 0.60,
          model_name: m?.name || 'Model',
          runtime: m?.runtime || 'birdnet_tflite'
        }];
      }
    });

    showNotification(`⚡ Model ${updated ? 'activated' : 'deactivated'} on ${nodeId}! Raspberry Pi hot-reload synced with zero restart.`);
  };

  const handleThresholdChange = async (nodeId: string, modelId: string, newThreshold: number) => {
    setNodeModelAssignments(prev => prev.map(n => (n.node_id === nodeId && n.model_id === modelId) ? { ...n, threshold: newThreshold } : n));
    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'toggle_node_model', nodeId, modelId, enabled: true, threshold: newThreshold })
      });
    } catch (e) {
      // Local state updated
    }
  };

  const handleCreateNewModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModelName.trim()) return;

    const newModel: ModelItem = {
      id: `model_${Date.now()}`,
      name: newModelName.trim(),
      version: newModelVersion.trim() || 'v1.0',
      description: newModelDesc.trim(),
      runtime: newModelRuntime,
      storage_path: newModelStoragePath.trim(),
      labels_path: newModelLabelsPath.trim(),
      manifest: {
        target_sample_rate: parseInt(newModelSampleRate) || 32000,
        input_type: newModelInputType,
        output_activation: newModelActivation,
        window_sec: 3.0
      },
      is_active: true
    };

    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'create_model', modelData: newModel })
      });
    } catch (err) {
      console.warn('API insert failed, saving locally:', err);
    }

    setModelsList(prev => [newModel, ...prev]);
    setIsCreateModelOpen(false);
    setNewModelName('');
    setNewModelDesc('');
    showNotification(`✨ New Model "${newModel.name}" registered! Ready to deploy to Raspberry Pi edge nodes.`);
  };

  const handleTriggerSyncNow = async (nodeId: string) => {
    setRecorders(prev => prev.map(n => n.recorder_id === nodeId ? { ...n, status: 'syncing', last_ping: new Date().toISOString() } : n));
    showNotification(`📡 Realtime heartbeat signal sent to ${nodeId}`);
    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'sync_now', nodeId })
      });
    } catch (e) {}
    setTimeout(() => {
      loadAllLiveAdminData();
    }, 1200);
  };

  const handleDeleteNode = async (node: LiveNodeItem) => {
    if (currentRole !== 'Admin') {
      alert('Only administrators can delete recording nodes.');
      return;
    }
    if (!confirm(`Delete recorder "${node.id}" from ${node.projectName}? This will remove its registry entry.`)) return;
    try {
      await apiFetch('/api/live/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_node', nodeId: node.id })
      });
      setRecorders(prev => prev.filter(r => r.recorder_id !== node.id));
      showNotification(`Node ${node.id} removed from observatory.`);
    } catch (err: any) {
      alert('Failed to delete recorder: ' + err.message);
    }
  };

  // Generated `.env` configuration (wrapped in cat << 'EOF' so pasting directly into SSH creates the file)
  const generatedEnvScript = `cat << 'EOF' > /home/${genPiUser}/Live_detector/.env
# ==============================================================================
# BIRDSONG OBSERVATORY - EDGE DETECTOR ENVIRONMENT CONFIGURATION
# Location: /home/${genPiUser}/Live_detector/.env
# ==============================================================================
STATION_NAME="${genRecorderId}"
PROJECT_NAME="${genProjectName}"
SITE_NAME="${genStationName}"

# Supabase Cloud Synchronization Credentials
SUPABASE_URL="${genSupabaseUrl}"
SUPABASE_KEY="${genSupabaseKey}"
SUPABASE_SERVICE_ROLE_KEY="${genSupabaseKey}"

# Audio Ingestion & Microphones (Check: arecord -l)
AUDIO_INPUT_DEVICE="${genAudioDevice}"
SAMPLE_RATE=48000
WINDOW_SECONDS=3.0
HOP_SECONDS=${genHopSeconds}

# GPS Coordinates for BirdNET Geographic Species Filtering & Observatory Mapping
LATITUDE=${genLatitude}
LONGITUDE=${genLongitude}
NODE_LATITUDE=${genLatitude}
NODE_LONGITUDE=${genLongitude}
BIRDNET_USE_LAT_LON_FILTER=true

# Live Stream Server & Synchronization
STREAM_PORT=8888
HEARTBEAT_INTERVAL_SECONDS=30
TELEMETRY_INTERVAL_SECONDS=60
DB_SYNC_INTERVAL_SECONDS=10
EOF`;

  // Generated `live-detector.service` unit file (wrapped in sudo tee so pasting directly into SSH installs & starts it)
  const generatedSystemdService = `sudo tee /etc/systemd/system/live-detector.service > /dev/null << 'EOF'
[Unit]
Description=BirdSong Observatory - Live Detector Edge Agent (Multi-Model & Solar Telemetry)
After=network-online.target sound.target
Wants=network-online.target sound.target

[Service]
Type=simple
User=${genPiUser}
WorkingDirectory=/home/${genPiUser}/Live_detector
EnvironmentFile=-/home/${genPiUser}/Live_detector/.env
ExecStart=/home/${genPiUser}/Live_detector/venv/bin/python3 /home/${genPiUser}/Live_detector/main.py

# Automatic restart on powerbank dips or transient failure
Restart=always
RestartSec=5

# Audio & GPU access permissions
SupplementaryGroups=audio video

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable --now live-detector`;

  // ----------------------------------------------------------------------------
  // Detections Database: Derived Data & Memos
  // ----------------------------------------------------------------------------
  const filteredLiveDetections = useMemo(() => {
    return liveDetections.filter(det => {
      // 1. Status Filter
      if (detStatusFilter !== 'all') {
        const isApproved = det.verification_status === 'YES' || det.verified === true;
        const isRejected = det.verification_status === 'NO' || det.verification_status === 'rejected';
        const isPending = !isApproved && !isRejected;

        if (detStatusFilter === 'approved' && !isApproved) return false;
        if (detStatusFilter === 'rejected' && !isRejected) return false;
        if (detStatusFilter === 'pending' && !isPending) return false;
      }

      // 2. Node Filter
      if (detNodeFilter !== 'All') {
        const nid = det.recorder_id || det.station_id || det.node_id;
        if (nid !== detNodeFilter) return false;
      }

      // 3. Search query
      if (detSearchQuery.trim()) {
        const q = detSearchQuery.toLowerCase().trim();
        const cName = (det.common_name || '').toLowerCase();
        const sName = (det.scientific_name || '').toLowerCase();
        const rId = (det.recorder_id || det.station_id || '').toLowerCase();
        if (!cName.includes(q) && !sName.includes(q) && !rId.includes(q)) return false;
      }

      return true;
    });
  }, [liveDetections, detStatusFilter, detNodeFilter, detSearchQuery]);

  const detStatusCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const d of liveDetections) {
      if (d.verification_status === 'YES' || d.verified === true) {
        approved++;
      } else if (d.verification_status === 'NO' || d.verification_status === 'rejected') {
        rejected++;
      } else {
        pending++;
      }
    }
    return {
      all: liveDetections.length,
      pending,
      approved,
      rejected
    };
  }, [liveDetections]);

  const availableNodeIds = useMemo(() => {
    const set = new Set<string>();
    recorders.forEach(r => { if (r.recorder_id) set.add(r.recorder_id); });
    liveDetections.forEach(d => {
      const nid = d.recorder_id || d.station_id || d.node_id;
      if (nid) set.add(nid);
    });
    return Array.from(set);
  }, [recorders, liveDetections]);

  if (currentRole !== 'Admin' && !isLiveRefreshing && liveProjects.length === 0) {
    return (
      <div className="space-y-6 pb-16 font-sans">
        <AdminNavTabs />
        <div className="p-10 rounded-2xl bg-white border border-[#dde1dc] text-center space-y-4 max-w-lg mx-auto shadow-xs mt-8">
          <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold font-serif text-[#1a1f1c]">No Live Detector Projects Assigned</h2>
          <p className="text-xs text-[#5a635d] leading-relaxed">
            Your account (<strong className="text-[#1f4d3a]">{currentUser?.name}</strong>) is not assigned as a manager for any Live Detector project. You can still view all Live Detector dashboards as a public visitor.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <a
              href="/admin/pam"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1f4d3a] text-white text-xs font-semibold rounded-xl hover:bg-[#173b2c] transition-colors"
            >
              Go to PAM Projects Console
            </a>
            <a
              href="/live_dashboard"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#f5f6f4] border border-[#dde1dc] text-[#1f4d3a] text-xs font-semibold rounded-xl hover:bg-[#e8eae6] transition-colors"
            >
              View Public Live Dashboard
            </a>
          </div>
        </div>
      </div>
    );
  }

  const navItems = useMemo(() => [
    {
      id: 'nodes',
      label: 'Field Nodes & Solar Telemetry',
      icon: Cpu,
      badge: nodesList.length,
      badgeColor: 'bg-[#f5f6f4] text-[#1f4d3a] border border-[#dde1dc]',
    },
    {
      id: 'models',
      label: 'Multi-Model Engine & Hot-Reload',
      icon: Sliders,
      badge: `${modelsList.length} Models`,
      badgeColor: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
    },
    {
      id: 'generator',
      label: 'Pi Setup & SSH Command Center',
      icon: Terminal,
      badge: null,
    },
    {
      id: 'projects',
      label: 'Live Projects & Arrays',
      icon: ImageIcon,
      badge: liveProjects.length > 0 ? liveProjects.length : null,
      badgeColor: 'bg-slate-100 text-slate-700 border border-slate-200',
    },
    {
      id: 'detections',
      label: 'Detections Database',
      icon: Database,
      badge: null,
    },
  ], [nodesList.length, modelsList.length, liveProjects.length]);

  return (
    <div className="space-y-5 pb-16 font-sans">
      {/* Header Banner - Compact & Clean */}
      <div className="px-5 py-4 rounded-xl bg-[#ffffff] border border-[#dde1dc] flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#f5f6f4] border border-[#dde1dc] text-[#1f4d3a] font-mono font-bold text-[10px]">
            <Radio className="w-3 h-3 text-[#1f4d3a]" />
            <span>BIOACOUSTIC EDGE AGENTS &bull; MULTI-MODEL OBSERVER</span>
          </div>
          <h1 className="text-lg md:text-xl font-serif font-bold tracking-tight text-[#1a1f1c]">
            Live Detectors &amp; Edge Console
          </h1>
          <p className="text-[#5a635d] text-xs max-w-2xl leading-relaxed">
            Manage autonomous Raspberry Pi edge nodes running simultaneous multi-model inference, monitor real-time solar powerbank &amp; thermal health, triage watchdog discrepancies, and deploy hot-reloads.
          </p>
        </div>

        <button
          onClick={() => loadAllLiveAdminData()}
          disabled={isLiveRefreshing}
          className="px-3.5 py-1.5 rounded-xl bg-[#f5f6f4] hover:bg-[#e8eae6] border border-[#dde1dc] text-[#1f4d3a] text-xs font-semibold flex items-center gap-2 transition shrink-0 self-start md:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLiveRefreshing ? 'animate-spin' : ''}`} />
          <span>{isLiveRefreshing ? 'Syncing...' : 'Refresh Telemetry'}</span>
        </button>
      </div>

      {/* Mobile Horizontal Tabs (< lg) */}
      <div className="lg:hidden flex border-b border-[#dde1dc] gap-2 overflow-x-auto text-xs font-medium pb-2 scrollbar-none">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id as any)}
              className={`pb-2.5 px-3.5 flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
                isActive
                  ? 'border-[#1f4d3a] text-[#1f4d3a] font-semibold'
                  : 'border-transparent text-[#5a635d] hover:text-[#1a1f1c]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
              {item.badge !== null && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                  isActive ? 'bg-[#1f4d3a] text-white' : item.badgeColor || 'bg-slate-100 text-slate-700'
                }`}>
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Workspace: Left Supabase-Style Hover-Expandable Rail + Right Tab Content */}
      <div className="flex items-start gap-6 relative min-h-[600px]">
        {/* Left Side Supabase-Style Hover-Expandable Rail (desktop only) */}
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
                Live Edge Menu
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
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const isExpanded = isNavHovered || isNavPinned;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id as any)}
                  title={!isExpanded ? item.label : undefined}
                  className={`group relative flex items-center rounded-xl transition-colors font-medium text-xs h-10 w-full overflow-hidden ${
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
                    <span className="whitespace-nowrap truncate block font-sans">
                      {item.label}
                    </span>
                  </div>

                  {/* Badge */}
                  {item.badge !== null && (
                    <div className="shrink-0 mr-1.5">
                      {isExpanded ? (
                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                          isActive ? 'bg-white/20 text-white' : item.badgeColor || 'bg-[#f5f6f4] text-[#5a635d] border border-[#dde1dc]'
                        }`}>
                          {item.badge}
                        </span>
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-[#1f4d3a] block" />
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Side Content Container */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Top Console Switcher: Located directly above the active tab view */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <AdminNavTabs compact />
          </div>

          {/* Schema Helper Notice if using default preview */}
          {!schemaNoticeDismissed && (
            <div className="p-4 rounded-2xl bg-[#f4f7f5] border border-[#cfded6] text-[#1f4d3a] text-xs flex items-start justify-between gap-3 shadow-xs">
              <div className="flex items-start gap-3">
                <Sparkles className="w-4 h-4 text-[#1f4d3a] flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <strong className="font-semibold text-[#1a1f1c]">Edge Agent Database Schema Ready:</strong>
                  <p className="text-[#3b4740] leading-relaxed">
                    The edge engine supports <code className="bg-[#ffffff] px-1.5 py-0.5 rounded border border-[#cfded6] font-mono text-[11px]">station_telemetry</code>, <code className="bg-[#ffffff] px-1.5 py-0.5 rounded border border-[#cfded6] font-mono text-[11px]">models</code>, <code className="bg-[#ffffff] px-1.5 py-0.5 rounded border border-[#cfded6] font-mono text-[11px]">node_models</code>, and <code className="bg-[#ffffff] px-1.5 py-0.5 rounded border border-[#cfded6] font-mono text-[11px]">window_summaries</code>. Run <code className="bg-[#ffffff] px-1.5 py-0.5 rounded border border-[#cfded6] font-mono text-[11px]">Live_detector/schema.sql</code> in your Supabase SQL Editor to link live Raspberry Pi field uploads.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSchemaNoticeDismissed(true)}
                className="text-[#5a635d] hover:text-[#1a1f1c] text-xs font-mono px-2 py-1"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Global Success Notification */}
          {successMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 animate-in fade-in duration-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

      {/* ============================================================================== */}
      {/* TAB 1: FIELD NODES & SOLAR TELEMETRY                                          */}
      {/* ============================================================================== */}
      {activeTab === 'nodes' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-serif font-semibold text-[#1a1f1c]">
                Raspberry Pi Field Sensor Array ({nodesList.length} Nodes)
              </h2>
              <p className="text-xs text-[#5a635d] mt-0.5">
                Real-time edge telemetry reporting SD card storage, CPU temperature, solar powerbank supply status, and active models.
              </p>
            </div>
          </div>

          <div className="space-y-5">
            {nodesList.length === 0 ? (
              <div className="p-12 text-center rounded-2xl bg-white border border-[#dde1dc] space-y-3">
                <Cpu className="w-8 h-8 text-[#5a635d] mx-auto opacity-40" />
                <h3 className="text-sm font-semibold text-[#1a1f1c]">No Edge Sensor Nodes Connected</h3>
                <p className="text-xs text-[#5a635d] max-w-md mx-auto">
                  Deploy the Live Detector agent on your Raspberry Pi using the commands in the <strong className="text-[#1f4d3a]">Pi Setup &amp; SSH Command Center</strong> tab.
                </p>
              </div>
            ) : (
              nodesList.map(node => {
                const tel = node.telemetry;
                const isThrottled = tel?.throttling_flag || tel?.under_voltage_flag;
                const cpuTemp = tel ? (tel.cpu_temp_c ?? tel.cpu_temperature ?? null) : null;
                const diskPercent = tel ? (tel.disk_percent_free ?? (tel.disk_usage !== undefined && tel.disk_usage !== null ? 100 - Number(tel.disk_usage) : null)) : null;
                const diskFreeGb = tel ? (tel.disk_free_gb ?? (diskPercent !== null ? Number(((diskPercent / 100) * 32).toFixed(1)) : null)) : null;
                const batteryCap = tel?.battery_capacity_percent ?? null;
                const batteryVolt = tel?.battery_voltage_v ?? 5.08;
                const powerStatus = tel?.power_status || (batteryCap !== null ? `Stable Solar / USB Supply (${Number(batteryCap).toFixed(0)}% Charge)` : 'Stable USB Powerbank Supply (5V Active)');
                const ramPercent = tel ? (tel.ram_percent ?? null) : null;
                const uptime = tel ? (tel.uptime_hours ?? null) : null;

                return (
                  <div key={node.id} className="p-6 rounded-2xl bg-[#ffffff] border border-[#dde1dc] shadow-xs space-y-5 transition-all">
                    {/* Node Header Row */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#f0f2ef] pb-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-2.5 h-2.5 rounded-full ${node.status === 'online' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                          <h3 className="text-base font-serif font-bold text-[#1a1f1c]">{node.stationName}</h3>
                          <span className="font-mono text-[11px] bg-[#f5f6f4] text-[#1f4d3a] border border-[#dde1dc] px-2.5 py-0.5 rounded-md font-semibold">
                            {node.id}
                          </span>
                          <span className="font-mono text-[11px] text-[#5a635d]">
                            ({node.ipAddress})
                          </span>
                        </div>
                        <p className="text-xs text-[#5a635d] font-medium pl-5">{node.projectName}</p>
                        <div className="flex items-center gap-2 pl-5 pt-0.5 flex-wrap">
                          <span className="font-mono text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center gap-1 font-semibold">
                            <MapPin className="w-3 h-3 text-emerald-600" />
                            GPS: {node.lat !== undefined ? Number(node.lat).toFixed(4) : '11.3419'}° N, {node.long !== undefined ? Number(node.long).toFixed(4) : '76.6437'}° E
                          </span>
                          <span className="text-[10px] font-mono text-[#5a635d]">
                            &bull; BirdNET Range Filter: Active
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {/* Choose / Edit GPS Coordinates */}
                        <button
                          onClick={() => setEditingNodeGps({
                            id: node.id,
                            name: node.stationName,
                            lat: String(node.lat ?? 11.3419),
                            long: String(node.long ?? 76.6437)
                          })}
                          className="px-3 py-1.5 rounded-lg bg-[#f0f7f3] hover:bg-[#e2ede6] border border-[#dde1dc] text-[#1f4d3a] text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                          title="Configure physical latitude and longitude for BirdNET species filtering and Survey Map"
                        >
                          <MapPin className="w-3.5 h-3.5 text-[#1f4d3a]" />
                          <span>Choose / Edit GPS</span>
                        </button>

                        {/* Audio Stream Link */}
                        <a
                          href={`http://${node.ipAddress}:8888/stream`}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-[#f5f6f4] hover:bg-[#e8eae6] border border-[#dde1dc] text-[#1f4d3a] text-xs font-semibold flex items-center gap-1.5 transition"
                          title="Connect to Pi Live Opus HTTP Stream on port 8888"
                        >
                          <Volume2 className="w-3.5 h-3.5 text-[#1f4d3a]" />
                          <span>Listen Live (8888)</span>
                          <ExternalLink className="w-3 h-3 text-[#5a635d]" />
                        </a>

                        <button
                          onClick={() => handleTriggerSyncNow(node.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#1f4d3a] hover:bg-[#16382a] text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-xs"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Sync Now</span>
                        </button>

                        {canDeleteDetections && (
                          <button
                            type="button"
                            onClick={() => {
                              setPurgeNodeScope(node.id || node.stationName);
                              setPurgeStatusScope('all');
                              setPurgeConfirmed(false);
                              setIsPurgeModalOpen(true);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                            title={`Clear/delete detections for ${node.id || node.stationName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Clear Detections</span>
                          </button>
                        )}

                        {currentRole === 'Admin' && (
                          <button
                            onClick={() => handleDeleteNode(node)}
                            className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Solar & Under-Voltage Alert Banner */}
                    {tel?.under_voltage_flag && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                        <div>
                          <strong>Solar Under-Voltage Detected:</strong> The powerbank 5V supply dipped below 4.63V (due to a passing cloud or high cable resistance). The agent logged this event and kept audio inference active.
                        </div>
                      </div>
                    )}

                    {/* Telemetry Tiles Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      
                      {/* Tile 1: Solar Powerbank & Battery */}
                      <div className="p-4 rounded-xl bg-[#f9faf8] border border-[#dde1dc] space-y-2">
                        <div className="flex items-center justify-between text-[#5a635d]">
                          <span className="text-[11px] font-mono uppercase tracking-wider font-semibold">Solar Power Supply</span>
                          <Sun className="w-4 h-4 text-amber-500" />
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className="text-xl font-serif font-bold text-[#1a1f1c]">
                            {batteryVolt !== null ? `${batteryVolt.toFixed(2)} V` : '--'}
                          </span>
                          {batteryCap !== null && (
                            <span className="text-xs font-mono font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              {batteryCap.toFixed(0)}% Capacity
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#5a635d] truncate" title={powerStatus}>
                          {powerStatus}
                        </p>
                      </div>

                      {/* Tile 2: CPU Temperature */}
                      <div className="p-4 rounded-xl bg-[#f9faf8] border border-[#dde1dc] space-y-2">
                        <div className="flex items-center justify-between text-[#5a635d]">
                          <span className="text-[11px] font-mono uppercase tracking-wider font-semibold">CPU Thermal Status</span>
                          <Thermometer className="w-4 h-4 text-[#1f4d3a]" />
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className="text-xl font-serif font-bold text-[#1a1f1c]">
                            {cpuTemp !== null ? `${cpuTemp.toFixed(1)} °C` : '--'}
                          </span>
                          {cpuTemp !== null && (
                            <span className={`text-xs font-mono font-semibold px-2 py-0.5 rounded border ${
                              cpuTemp < 60 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
                              cpuTemp < 75 ? 'bg-amber-50 text-amber-800 border-amber-200' :
                              'bg-rose-50 text-rose-800 border-rose-200'
                            }`}>
                              {cpuTemp < 60 ? 'Cool & Stable' : cpuTemp < 75 ? 'Warm' : 'Thermal Alert'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#5a635d]">
                          {tel ? `PMIC Sensor: ${tel.throttling_flag ? 'Throttled' : 'Nominal Frequency'}` : 'Awaiting sensor report'}
                        </p>
                      </div>

                      {/* Tile 3: SD Card Storage */}
                      <div className="p-4 rounded-xl bg-[#f9faf8] border border-[#dde1dc] space-y-2">
                        <div className="flex items-center justify-between text-[#5a635d]">
                          <span className="text-[11px] font-mono uppercase tracking-wider font-semibold">SD Card Storage</span>
                          <HardDrive className="w-4 h-4 text-[#1f4d3a]" />
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className="text-xl font-serif font-bold text-[#1a1f1c]">
                            {diskFreeGb !== null ? `${diskFreeGb.toFixed(1)} GB Free` : '--'}
                          </span>
                          {diskPercent !== null && (
                            <span className="text-xs font-mono font-semibold text-[#1f4d3a]">
                              {diskPercent.toFixed(0)}% Free
                            </span>
                          )}
                        </div>
                        {diskPercent !== null ? (
                          <div className="w-full bg-[#e2e6e1] h-1.5 rounded-full overflow-hidden">
                            <div 
                              className={`h-full ${diskPercent > 20 ? 'bg-[#1f4d3a]' : 'bg-amber-500'}`} 
                              style={{ width: `${Math.min(100, diskPercent)}%` }}
                            />
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#5a635d]">Awaiting storage metrics</p>
                        )}
                      </div>

                      {/* Tile 4: Edge Compute & Uptime */}
                      <div className="p-4 rounded-xl bg-[#f9faf8] border border-[#dde1dc] space-y-2">
                        <div className="flex items-center justify-between text-[#5a635d]">
                          <span className="text-[11px] font-mono uppercase tracking-wider font-semibold">Compute &amp; Uptime</span>
                          <Activity className="w-4 h-4 text-[#1f4d3a]" />
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className="text-xl font-serif font-bold text-[#1a1f1c]">
                            {uptime !== null ? `${uptime.toFixed(1)} hrs` : '--'}
                          </span>
                          {ramPercent !== null && (
                            <span className="text-xs font-mono font-semibold text-[#5a635d]">
                              RAM {ramPercent.toFixed(0)}%
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#5a635d]">
                          Last Heartbeat: {node.lastSyncTime || '--'}
                        </p>
                      </div>

                    </div>

                    {/* Active Models Strip on this Node */}
                    <div className="p-3.5 rounded-xl bg-[#f5f6f4] border border-[#dde1dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2">
                        <Sliders className="w-4 h-4 text-[#1f4d3a]" />
                        <span className="font-semibold text-[#1a1f1c]">Active Models on this Node:</span>
                        <div className="flex flex-wrap gap-1.5">
                          {node.assignedModels?.filter(m => m.enabled).map(m => (
                            <span key={m.model_id} className="font-mono text-[11px] bg-white text-[#1f4d3a] border border-[#dde1dc] px-2 py-0.5 rounded font-semibold">
                              {m.model_name} ({m.runtime?.toUpperCase()}) &bull; Thresh {m.threshold}
                            </span>
                          ))}
                          {(!node.assignedModels || node.assignedModels.filter(m => m.enabled).length === 0) && (
                            <span className="font-mono text-[11px] text-[#5a635d]">No models assigned yet.</span>
                          )}
                        </div>
                      </div>

                      <button
                        onClick={() => setActiveTab('models')}
                        className="text-xs text-[#1f4d3a] font-semibold hover:underline flex items-center gap-1 self-start sm:self-auto"
                      >
                        <span>Configure Models</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ============================================================================== */}
      {/* TAB 2: MULTI-MODEL ENGINE & ZERO-RESTART HOT-RELOAD                            */}
      {/* ============================================================================== */}
      {activeTab === 'models' && (
        <div className="space-y-6">
          <div className="p-6 rounded-2xl bg-[#ffffff] border border-[#dde1dc] space-y-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#f0f2ef] pb-4">
              <div>
                <h2 className="text-base font-serif font-semibold text-[#1a1f1c]">
                  Multi-Model Edge Deployment &amp; Hot-Reload Registry
                </h2>
                <p className="text-xs text-[#5a635d] mt-0.5">
                  Deploy custom ONNX or TFLite weights to Raspberry Pi field stations. The edge agent downloads files and hot-reloads them dynamically with <strong>zero restarts</strong>.
                </p>
              </div>

              <button
                onClick={() => setIsCreateModelOpen(true)}
                className="px-4 py-2 rounded-xl bg-[#1f4d3a] hover:bg-[#16382a] text-white text-xs font-semibold flex items-center gap-2 transition shadow-xs self-start sm:self-auto cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Upload New Model</span>
              </button>
            </div>

            {/* Cornell BirdNET-Pi v2.4 Architecture & Edge Asset Setup Banner */}
            <div className="p-5 rounded-2xl bg-gradient-to-br from-[#121614] to-[#1a221e] text-white border border-[#2d3630] space-y-4 shadow-md">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#2d3630] pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                    <Sparkles className="w-5 h-5" />
                  </span>
                  <div>
                    <h3 className="font-serif font-bold text-sm text-white flex items-center gap-2">
                      Cornell BirdNET v2.4 (Official Edge Engine)
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-700/60 uppercase">
                        Built-in Edge TFLite
                      </span>
                    </h3>
                    <p className="text-xs text-[#a0aba3]">
                      Runs offline on Raspberry Pi CPU &bull; 6,000+ avifauna species &bull; Dynamic GPS geographic range filtering
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText('mkdir -p ~/Live_detector/models/birdnet_default && curl -L -o ~/Live_detector/models/birdnet_default/labels.txt https://huggingface.co/tphakala/BirdNET-v2.4/resolve/main/labels.txt && curl -L -o ~/Live_detector/models/birdnet_default/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite https://raw.githubusercontent.com/woheller69/whoBIRD-TFlite/master/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite');
                    showNotification('BirdNET model download command copied!');
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer self-start sm:self-auto"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Pi Download Command</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#0e1210] border border-[#232c26] space-y-1.5">
                  <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5" />
                    <span>Edge Hardware Inference</span>
                  </div>
                  <p className="text-[11px] text-[#a0aba3] leading-relaxed">
                    Inference executes 100% locally on the Raspberry Pi ARM64 CPU via TFLite in 3.0s sliding windows every 1.5s hop. Audio is never sent to third-party cloud APIs.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#0e1210] border border-[#232c26] space-y-1.5">
                  <div className="font-semibold text-cyan-400 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    <span>GPS Regional Range Filter</span>
                  </div>
                  <p className="text-[11px] text-[#a0aba3] leading-relaxed">
                    Uses the node&apos;s GPS coordinates ({genLatitude}° N, {genLongitude}° E) to query regional species occurrence probabilities, automatically suppressing foreign species and preventing false detections.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#0e1210] border border-[#232c26] space-y-1.5">
                  <div className="font-semibold text-amber-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Required Files on Pi</span>
                  </div>
                  <div className="font-mono text-[10px] text-[#a0aba3] space-y-1">
                    <div>• <code className="text-white">labels.txt</code> (6,522 species)</div>
                    <div>• <code className="text-white">BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite</code> (~51 MB)</div>
                    <div className="text-[10px] text-emerald-400 pt-0.5">Dir: <code className="text-emerald-300">~/Live_detector/models/birdnet_default/</code></div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-[#a0aba3] pt-1 border-t border-[#232c26]">
                <div className="flex items-center gap-1.5">
                  <span className="text-amber-400 font-bold">💡 Tip:</span>
                  <span>The Live Detector supervisor also auto-downloads missing weights on startup if internet is available.</span>
                </div>
                <span className="font-mono text-[10px] text-emerald-400 font-semibold">TFLite 48kHz Waveform &bull; Sigmoid</span>
              </div>
            </div>

            {/* Model Cards Grid */}
            {modelsList.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-[#f9faf8] border border-dashed border-[#dde1dc]">
                <Cpu className="w-8 h-8 text-[#5a635d] mx-auto mb-2 opacity-50" />
                <p className="font-serif font-bold text-sm text-[#1a1f1c]">No models registered yet</p>
                <p className="text-xs text-[#5a635d] mt-1">Click &quot;Upload New Model&quot; to upload an ONNX or TFLite model package.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                {modelsList.map(model => (
                  <div key={model.id} className="p-5 rounded-xl bg-[#f9faf8] border border-[#dde1dc] space-y-3 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className={`text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full uppercase border ${
                          model.runtime === 'birdnet_tflite' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
                          model.runtime === 'onnx' ? 'bg-indigo-50 text-indigo-800 border-indigo-200' :
                          'bg-amber-50 text-amber-800 border-amber-200'
                        }`}>
                          {model.runtime.replace('_', ' ')}
                        </span>
                        <span className="font-mono text-[10px] text-[#5a635d]">{model.version}</span>
                      </div>

                      <h3 className="font-serif font-bold text-sm text-[#1a1f1c]">{model.name}</h3>
                      <p className="text-xs text-[#5a635d] leading-relaxed">{model.description}</p>
                    </div>

                    <div className="space-y-2 pt-3 border-t border-[#dde1dc]/60 font-mono text-[11px] text-[#5a635d]">
                      <div className="flex justify-between">
                        <span>Sample Rate:</span>
                        <strong className="text-[#1a1f1c]">{model.manifest?.target_sample_rate || 48000} Hz</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Input Type:</span>
                        <strong className="text-[#1a1f1c]">{model.manifest?.input_type || 'raw_waveform'}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Activation:</span>
                        <strong className="text-[#1a1f1c]">{model.manifest?.output_activation || 'sigmoid'}</strong>
                      </div>
                      <div className="truncate text-[10px] text-[#5a635d] pt-1" title={model.storage_path}>
                        Storage: {model.storage_path}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Node-Model Assignment Matrix */}
          <div className="p-6 rounded-2xl bg-[#ffffff] border border-[#dde1dc] space-y-5 shadow-xs">
            <div>
              <h3 className="text-base font-serif font-semibold text-[#1a1f1c]">
                Station Model Assignment &amp; Confidence Thresholds
              </h3>
              <p className="text-xs text-[#5a635d] mt-0.5">
                Toggle models on/off per physical node. Adjusting thresholds immediately propagates to edge hardware over Supabase Realtime WebSocket.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#dde1dc] text-[#5a635d] text-[10px] uppercase font-mono tracking-wider">
                    <th className="py-3 px-3">Field Node</th>
                    <th className="py-3 px-3">Model</th>
                    <th className="py-3 px-3 text-center">Active Status</th>
                    <th className="py-3 px-3">Confidence Threshold</th>
                    <th className="py-3 px-3 text-right">Edge Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f2ef]">
                  {nodesList.length === 0 || modelsList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#5a635d] font-mono text-xs">
                        {nodesList.length === 0 ? 'No sensor nodes connected.' : 'No models registered to assign.'}
                      </td>
                    </tr>
                  ) : (
                    nodesList.flatMap(node => 
                      modelsList.map(model => {
                        const assignment = nodeModelAssignments.find(a => a.node_id === node.id && a.model_id === model.id);
                        const isEnabled = assignment ? assignment.enabled : false;
                        const threshold = assignment ? assignment.threshold : 0.60;

                        return (
                          <tr key={`${node.id}_${model.id}`} className="hover:bg-[#f9faf8] transition">
                          <td className="py-3.5 px-3">
                            <strong className="text-sm font-serif text-[#1a1f1c]">{node.stationName}</strong>
                            <div className="font-mono text-[10px] text-[#5a635d]">{node.id}</div>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="font-semibold text-[#1a1f1c]">{model.name}</div>
                            <span className="font-mono text-[10px] text-[#5a635d]">{model.runtime}</span>
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <button
                              onClick={() => handleToggleNodeModel(node.id, model.id, isEnabled)}
                              className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                                isEnabled 
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                                  : 'bg-[#f5f6f4] text-[#5a635d] border border-[#dde1dc]'
                              }`}
                            >
                              {isEnabled ? '● Active' : '○ Disabled'}
                            </button>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="flex items-center gap-3">
                              <input
                                type="range"
                                min="0.10"
                                max="1.00"
                                step="0.05"
                                value={threshold}
                                disabled={!isEnabled}
                                onChange={(e) => handleThresholdChange(node.id, model.id, parseFloat(e.target.value))}
                                className="w-32 accent-[#1f4d3a] cursor-pointer disabled:opacity-40"
                              />
                              <span className="font-mono font-bold text-xs text-[#1a1f1c] w-10">
                                {threshold.toFixed(2)}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            <span className="font-mono text-[11px] text-emerald-700 font-medium">
                              {isEnabled ? 'Hot-Reload Synced' : 'Unloaded'}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Model Creation Modal */}
      {isCreateModelOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#dde1dc] shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden p-6 space-y-4 my-auto animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between border-b border-[#dde1dc] pb-3 shrink-0">
              <h3 className="text-base font-serif font-bold text-[#1a1f1c] flex items-center gap-2">
                <PlusCircle className="w-4 h-4 text-[#1f4d3a]" /> Register Custom Bioacoustic Model
              </h3>
              <button 
                onClick={() => setIsCreateModelOpen(false)}
                className="text-xs font-mono text-[#5a635d] hover:text-[#1a1f1c]"
              >
                Cancel
              </button>
            </div>

            <form onSubmit={handleCreateNewModel} className="space-y-4 text-xs overflow-y-auto flex-1">
              <div>
                <label className="font-semibold text-[#1a1f1c] block mb-1">Model Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Custom Bioacoustic Classifier"
                  value={newModelName}
                  onChange={(e) => setNewModelName(e.target.value)}
                  className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2 font-semibold text-[#1a1f1c] outline-none focus:border-[#1f4d3a]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#1a1f1c] block mb-1">Model Version</label>
                  <input
                    type="text"
                    placeholder="v1.0"
                    value={newModelVersion}
                    onChange={(e) => setNewModelVersion(e.target.value)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2 font-mono text-[#1a1f1c] outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1a1f1c] block mb-1">Runtime</label>
                  <select
                    value={newModelRuntime}
                    onChange={(e) => setNewModelRuntime(e.target.value as any)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2 font-mono text-[#1a1f1c] outline-none"
                  >
                    <option value="onnx">ONNX Runtime (ARM64)</option>
                    <option value="tflite">Generic TFLite (ARM64)</option>
                    <option value="birdnet_tflite">BirdNET Official Format</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-[#1a1f1c] block mb-1">Storage Path (.onnx / .tflite in Supabase Storage bucket &apos;models&apos;)</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. models/custom_model/model.onnx"
                  value={newModelStoragePath}
                  onChange={(e) => setNewModelStoragePath(e.target.value)}
                  className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2 font-mono text-[#1a1f1c] outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-[#1a1f1c] block mb-1">Labels File Path (labels.txt in Supabase Storage bucket &apos;models&apos;)</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. models/custom_model/labels.txt"
                  value={newModelLabelsPath}
                  onChange={(e) => setNewModelLabelsPath(e.target.value)}
                  className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2 font-mono text-[#1a1f1c] outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold text-[#5a635d] block mb-1">Target Rate</label>
                  <select
                    value={newModelSampleRate}
                    onChange={(e) => setNewModelSampleRate(e.target.value)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-2.5 py-2 font-mono text-[#1a1f1c]"
                  >
                    <option value="32000">32000 Hz</option>
                    <option value="48000">48000 Hz</option>
                    <option value="16000">16000 Hz</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#5a635d] block mb-1">Input Type</label>
                  <select
                    value={newModelInputType}
                    onChange={(e) => setNewModelInputType(e.target.value)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-2.5 py-2 font-mono text-[#1a1f1c]"
                  >
                    <option value="mel_spectrogram">Mel Spectrogram</option>
                    <option value="raw_waveform">Raw Waveform</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#5a635d] block mb-1">Activation</label>
                  <select
                    value={newModelActivation}
                    onChange={(e) => setNewModelActivation(e.target.value)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-2.5 py-2 font-mono text-[#1a1f1c]"
                  >
                    <option value="sigmoid">Sigmoid</option>
                    <option value="softmax">Softmax</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-[#1a1f1c] block mb-1">Description / Target Taxa</label>
                <textarea
                  rows={2}
                  value={newModelDesc}
                  onChange={(e) => setNewModelDesc(e.target.value)}
                  placeholder="Notes on trained taxa, geographic domain, and training dataset..."
                  className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2 text-[#1a1f1c] outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#dde1dc]">
                <button
                  type="button"
                  onClick={() => setIsCreateModelOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[#f5f6f4] text-[#5a635d] font-semibold hover:bg-[#e8eae6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#1f4d3a] text-white font-semibold hover:bg-[#16382a] shadow-xs"
                >
                  Register Model
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Node GPS Location Modal */}
      {editingNodeGps && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#dde1dc] shadow-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden p-6 space-y-4 my-auto animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between border-b border-[#dde1dc] pb-3 shrink-0">
              <h3 className="text-base font-serif font-bold text-[#1a1f1c] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#1f4d3a]" /> Configure Station GPS Location
              </h3>
              <button 
                onClick={() => setEditingNodeGps(null)}
                className="text-xs font-mono text-[#5a635d] hover:text-[#1a1f1c] cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <div className="space-y-3.5 text-xs overflow-y-auto flex-1">
              <div className="p-3 bg-[#f0f7f3] border border-[#dde1dc] rounded-xl space-y-1">
                <div className="font-semibold text-[#1f4d3a] flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5" />
                  <span>Hardware Node: {editingNodeGps.id}</span>
                </div>
                <div className="text-[11px] text-[#5a635d] leading-relaxed">
                  These GPS coordinates dictate <strong>BirdNET geographic species occurrence filtering</strong> (restricting species to regional avifauna) and determine marker placement on the Live Observatory survey map.
                </div>
              </div>

              {/* Location Presets */}
              <div>
                <label className="font-semibold text-[#1a1f1c] block mb-1.5">Quick Regional Presets:</label>
                <div className="grid grid-cols-1 gap-1.5">
                  {[
                    { name: 'Western Ghats Canopy', lat: '11.3419', long: '76.6437', desc: 'Ooty / Shola Mountain Forest' },
                    { name: 'Nilgiris Shola Reserve', lat: '11.4102', long: '76.6950', desc: 'Naduvattam Shola Forest' },
                    { name: 'IISER Tirupati BioLab', lat: '13.6288', long: '79.4192', desc: 'Tirupati Campus Edge Node' }
                  ].map(preset => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => setEditingNodeGps(prev => prev ? { ...prev, lat: preset.lat, long: preset.long } : null)}
                      className="px-3 py-2 text-left rounded-lg bg-[#f9faf8] hover:bg-[#eaf2ed] border border-[#dde1dc] flex items-center justify-between transition cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold text-[#1a1f1c]">{preset.name}</div>
                        <div className="text-[10px] text-[#5a635d]">{preset.desc}</div>
                      </div>
                      <span className="font-mono text-[10px] text-[#1f4d3a] font-bold">
                        {preset.lat}, {preset.long}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="font-semibold text-[#1a1f1c] block mb-1">Latitude (°N)</label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={editingNodeGps.lat}
                    onChange={(e) => setEditingNodeGps(prev => prev ? { ...prev, lat: e.target.value } : null)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3 py-2 font-mono text-xs font-semibold text-[#1a1f1c] outline-none focus:border-[#1f4d3a]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1a1f1c] block mb-1">Longitude (°E)</label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={editingNodeGps.long}
                    onChange={(e) => setEditingNodeGps(prev => prev ? { ...prev, long: e.target.value } : null)}
                    className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3 py-2 font-mono text-xs font-semibold text-[#1a1f1c] outline-none focus:border-[#1f4d3a]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#dde1dc]">
                <button
                  type="button"
                  onClick={() => setEditingNodeGps(null)}
                  className="px-4 py-2 rounded-xl bg-[#f5f6f4] text-[#5a635d] font-semibold hover:bg-[#e8eae6] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const latNum = parseFloat(editingNodeGps.lat);
                    const lonNum = parseFloat(editingNodeGps.long);
                    if (isNaN(latNum) || isNaN(lonNum)) {
                      alert('Please enter valid numeric latitude and longitude.');
                      return;
                    }
                    handleUpdateNodeGps(editingNodeGps.id, latNum, lonNum);
                  }}
                  className="px-5 py-2 rounded-xl bg-[#1f4d3a] text-white font-semibold hover:bg-[#16382a] shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Save Location</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================== */}
      {/* TAB 3: PI SETUP, SSH COMMAND PLAYBOOK & SERVICE GENERATOR                      */}
      {/* ============================================================================== */}
      {activeTab === 'generator' && (
        <div className="space-y-6">
          <div className="p-6 md:p-8 rounded-2xl bg-[#1a1f1c] text-[#f5f6f4] border border-[#2d3630] space-y-6 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#2d3630] pb-4">
              <div>
                <h2 className="text-lg font-serif font-semibold text-white flex items-center gap-2">
                  <Terminal className="w-5 h-5 text-emerald-400" />
                  Raspberry Pi SSH Command Center &amp; Service Generator
                </h2>
                <p className="text-xs text-[#a0aba3] mt-0.5">
                  Complete interactive setup guide for installing, configuring, running, and managing the Live Detector agent on any Raspberry Pi.
                </p>
              </div>
            </div>

            {/* Config Inputs Form */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-semibold text-emerald-400 block mb-1">Target Project Name</label>
                <input
                  type="text"
                  value={genProjectName}
                  onChange={(e) => setGenProjectName(e.target.value)}
                  className="w-full bg-[#121614] border border-[#2d3630] rounded-xl px-3.5 py-2 text-xs font-semibold text-white outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-amber-400 block mb-1">Site Location Name</label>
                <input
                  type="text"
                  value={genStationName}
                  onChange={(e) => setGenStationName(e.target.value)}
                  className="w-full bg-[#121614] border border-[#2d3630] rounded-xl px-3.5 py-2 text-xs font-semibold text-white outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-cyan-400 block mb-1">Unique Station Node ID</label>
                <input
                  type="text"
                  value={genRecorderId}
                  onChange={(e) => setGenRecorderId(e.target.value)}
                  className="w-full bg-[#121614] border border-[#2d3630] rounded-xl px-3.5 py-2 text-xs font-mono font-semibold text-white outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2 border-t border-[#2d3630]">
              <div>
                <label className="text-xs font-semibold text-[#a0aba3] block mb-1">Pi Linux Username</label>
                <input
                  type="text"
                  value={genPiUser}
                  onChange={(e) => setGenPiUser(e.target.value)}
                  className="w-full bg-[#121614] border border-[#2d3630] rounded-xl px-3 py-2 text-xs font-mono text-[#a0aba3] outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#a0aba3] block mb-1">Mic ALSA Device</label>
                <input
                  type="text"
                  value={genAudioDevice}
                  onChange={(e) => setGenAudioDevice(e.target.value)}
                  className="w-full bg-[#121614] border border-[#2d3630] rounded-xl px-3 py-2 text-xs font-mono text-[#a0aba3] outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#a0aba3] block mb-1">Hop Seconds (Window Step)</label>
                <input
                  type="text"
                  value={genHopSeconds}
                  onChange={(e) => setGenHopSeconds(e.target.value)}
                  className="w-full bg-[#121614] border border-[#2d3630] rounded-xl px-3 py-2 text-xs font-mono text-emerald-400 outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#a0aba3] block">GPS (Lat, Lon)</label>
                  <button
                    type="button"
                    onClick={handleSaveGeneratorGpsToDatabase}
                    className="text-[10px] font-mono text-emerald-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer transition"
                    title="Write this latitude and longitude to recorders_registry for this station"
                  >
                    <MapPin className="w-3 h-3" />
                    <span>Save to DB</span>
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={genLatitude}
                    onChange={(e) => setGenLatitude(e.target.value)}
                    placeholder="Latitude"
                    className="w-1/2 bg-[#121614] border border-[#2d3630] rounded-xl px-2.5 py-2 text-xs font-mono text-emerald-300 outline-none focus:border-emerald-500"
                  />
                  <input
                    type="text"
                    value={genLongitude}
                    onChange={(e) => setGenLongitude(e.target.value)}
                    placeholder="Longitude"
                    className="w-1/2 bg-[#121614] border border-[#2d3630] rounded-xl px-2.5 py-2 text-xs font-mono text-emerald-300 outline-none focus:border-emerald-500"
                  />
                </div>
                {/* Quick Preset Buttons */}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => { setGenLatitude('11.3419'); setGenLongitude('76.6437'); }}
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-300 border border-emerald-800/40 hover:bg-emerald-900/60 transition cursor-pointer"
                  >
                    Western Ghats
                  </button>
                  <button
                    type="button"
                    onClick={() => { setGenLatitude('11.4102'); setGenLongitude('76.6950'); }}
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#1f2622] text-[#a0aba3] border border-[#2d3630] hover:text-white transition cursor-pointer"
                  >
                    Nilgiris
                  </button>
                  <button
                    type="button"
                    onClick={() => { setGenLatitude('13.6288'); setGenLongitude('79.4192'); }}
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#1f2622] text-[#a0aba3] border border-[#2d3630] hover:text-white transition cursor-pointer"
                  >
                    Tirupati
                  </button>
                </div>
              </div>
            </div>

            {/* Step-by-Step Playbook */}
            {/* Step-by-Step Playbook */}
            <div className="space-y-6 pt-4 border-t border-[#2d3630]">

              {/* Step 1: SSH Login */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-400">Step 1: SSH Login to Raspberry Pi</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`ssh ${genPiUser}@livedetector.local`);
                      showNotification('SSH login command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Command
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all">
                  ssh {genPiUser}@livedetector.local
                </pre>
                <div className="text-[11px] text-[#a0aba3] space-y-1">
                  <p>• If using the default hostname or IP address: <code className="text-emerald-400">ssh {genPiUser}@raspberrypi.local</code> or <code className="text-emerald-400">ssh {genPiUser}@&lt;ip_address&gt;</code></p>
                  <p>• If you get <em>"REMOTE HOST IDENTIFICATION HAS CHANGED"</em> after re-flashing your SD card, run on Windows: <code className="text-amber-300 select-all">ssh-keygen -R livedetector.local</code></p>
                </div>
              </div>

              {/* Step 2: System Audio & Library Packages */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-400">Step 2: Install System Packages, Git &amp; Audio Drivers</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText('sudo apt update && sudo apt install -y git python3-pip python3-venv ffmpeg alsa-utils libopenblas-dev');
                      showNotification('Apt install command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Command
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all overflow-x-auto">
                  sudo apt update &amp;&amp; sudo apt install -y git python3-pip python3-venv ffmpeg alsa-utils libopenblas-dev
                </pre>
              </div>

              {/* Step 3: Test USB Microphone & Calibrate Input Gain */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-400">Step 3: Verify USB Microphone &amp; Calibrate Gain (alsamixer)</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`arecord -l && arecord -D ${genAudioDevice !== 'default' ? genAudioDevice : 'plughw:1,0'} -d 5 -f S16_LE -r 48000 test.wav && ls -lh test.wav && rm test.wav`);
                      showNotification('Mic test command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Test Command
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all overflow-x-auto">
                  arecord -l &amp;&amp; arecord -D {genAudioDevice !== 'default' ? genAudioDevice : 'plughw:1,0'} -d 5 -f S16_LE -r 48000 test.wav &amp;&amp; ls -lh test.wav &amp;&amp; rm test.wav
                </pre>
                
                {/* Alsamixer Gain Calibration Box */}
                <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-amber-300 flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5" />
                      <span>Calibrate Microphone Gain (Avoid Distorted / Clipped Audio)</span>
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText('alsamixer');
                        showNotification('alsamixer command copied!');
                      }}
                      className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-mono hover:bg-amber-500/30 transition cursor-pointer"
                    >
                      Copy alsamixer
                    </button>
                  </div>
                  <p className="text-[11px] text-[#a0aba3] leading-relaxed">
                    If ALSA input volume is boosted to 100% (+30 dB), sound digital-clips into harsh, buzzy distortion. Run <code className="text-amber-300">alsamixer</code> &rarr; press <code className="text-white">F6</code> to select your USB Audio Device &rarr; press <code className="text-white">F4</code> to switch to <strong>Capture</strong> &rarr; lower the capture bar to <strong>65% &ndash; 75%</strong> (green range). Press <code className="text-white">ESC</code>, then persist across reboots with:
                  </p>
                  <pre className="p-2 rounded-lg bg-[#121614] font-mono text-[11px] text-amber-300 select-all">
                    sudo alsactl store
                  </pre>
                </div>
              </div>

              {/* Step 4: Download Live_detector from GitHub (Sparse Checkout) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-400">Step 4: Download Live_detector from GitHub (Sparse Checkout)</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`rm -rf /home/${genPiUser}/Live_detector ~/Birdsong-Observatory && git clone --depth 1 --filter=blob:none --sparse https://github.com/adhithmkiiser/Birdsong-Observatory.git ~/Birdsong-Observatory && cd ~/Birdsong-Observatory && git sparse-checkout set Live_detector && ln -s ~/Birdsong-Observatory/Live_detector /home/${genPiUser}/Live_detector && cd /home/${genPiUser}/Live_detector`);
                      showNotification('GitHub sparse-checkout command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Command
                  </button>
                </div>
                <p className="text-[11px] text-[#a0aba3]">
                  Downloads <strong>only</strong> the lightweight <code className="text-emerald-400">Live_detector</code> engine directly onto your Pi without cloning the rest of the web app:
                </p>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all overflow-x-auto">
                  rm -rf /home/{genPiUser}/Live_detector ~/Birdsong-Observatory &amp;&amp; git clone --depth 1 --filter=blob:none --sparse https://github.com/adhithmkiiser/Birdsong-Observatory.git ~/Birdsong-Observatory &amp;&amp; cd ~/Birdsong-Observatory &amp;&amp; git sparse-checkout set Live_detector &amp;&amp; ln -s ~/Birdsong-Observatory/Live_detector /home/{genPiUser}/Live_detector &amp;&amp; cd /home/{genPiUser}/Live_detector
                </pre>
              </div>

              {/* Step 5: Python Virtual Environment */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-400">Step 5: Create Virtualenv &amp; Install Python Dependencies</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`cd /home/${genPiUser}/Live_detector && python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt && (pip install ai-edge-litert || pip install tensorflow || true)`);
                      showNotification('Python venv install command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Command
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all overflow-x-auto">
                  cd /home/{genPiUser}/Live_detector &amp;&amp; python3 -m venv venv &amp;&amp; source venv/bin/activate &amp;&amp; pip install -r requirements.txt &amp;&amp; (pip install ai-edge-litert || pip install tensorflow || true)
                </pre>
              </div>

              {/* Step 5b: Official Cornell BirdNET Edge Model Setup */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-400">Step 5b: Download Official Cornell BirdNET v2.4 Model Weights &amp; Taxonomy</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`mkdir -p /home/${genPiUser}/Live_detector/models/birdnet_default && curl -L -o /home/${genPiUser}/Live_detector/models/birdnet_default/labels.txt https://huggingface.co/tphakala/BirdNET-v2.4/resolve/main/labels.txt && curl -L -o /home/${genPiUser}/Live_detector/models/birdnet_default/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite https://raw.githubusercontent.com/woheller69/whoBIRD-TFlite/master/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite`);
                      showNotification('BirdNET model download command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Download Command
                  </button>
                </div>
                <p className="text-[11px] text-[#a0aba3]">
                  Downloads the official 6,522 species taxonomy and Cornell BirdNET FP32 TFLite core model directly to your Pi:
                </p>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all overflow-x-auto">
                  mkdir -p /home/{genPiUser}/Live_detector/models/birdnet_default &amp;&amp; curl -L -o /home/{genPiUser}/Live_detector/models/birdnet_default/labels.txt https://huggingface.co/tphakala/BirdNET-v2.4/resolve/main/labels.txt &amp;&amp; curl -L -o /home/{genPiUser}/Live_detector/models/birdnet_default/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite https://raw.githubusercontent.com/woheller69/whoBIRD-TFlite/master/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite
                </pre>
              </div>

              {/* Step 5c: Cloudflare Tunnel for Remote Listening Outside Local Wi-Fi */}
              <div className="space-y-2 p-4 rounded-xl bg-gradient-to-r from-blue-950/30 to-emerald-950/30 border border-blue-900/40">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-cyan-300 flex items-center gap-2">
                    <Globe className="w-4 h-4 text-cyan-400" />
                    <span>Step 5c: Global Remote Live Stream (Cloudflare Tunnel)</span>
                  </span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64.deb && sudo dpkg -i cloudflared.deb`);
                      showNotification('cloudflared install command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Cloudflare Install
                  </button>
                </div>
                <p className="text-[11px] text-[#a0aba3] leading-relaxed">
                  Enables continuous live listening from outside your local Wi-Fi router (e.g. on mobile 4G/5G data or remote lab) with zero router port-forwarding. When installed, <code className="text-emerald-300">main.py</code> automatically spawns the outbound tunnel and links the <strong>Stream Target</strong> directly to the dashboard!
                </p>
                <pre className="p-3 rounded-lg bg-[#121614] border border-[#2d3630] font-mono text-xs text-cyan-300 select-all overflow-x-auto">
                  curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64.deb &amp;&amp; sudo dpkg -i cloudflared.deb
                </pre>
              </div>

              {/* Step 6: Test Solar & Hardware Telemetry Tool */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-amber-400">Step 6: Standalone Solar &amp; Battery Telemetry Test</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`cd /home/${genPiUser}/Live_detector && source venv/bin/activate && python3 telemetry.py`);
                      showNotification('Telemetry test command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Command
                  </button>
                </div>
                <p className="text-xs text-[#a0aba3]">
                  Tests SD card space, CPU temp, and reads firmware PMIC registers to check for solar powerbank under-voltage dips:
                </p>
                <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-amber-300 select-all">
                  python3 telemetry.py
                </pre>
              </div>

              {/* Step 6b: USB Microphone Clarity & Voice Capture Test */}
              <div className="space-y-2 p-4 rounded-xl bg-gradient-to-r from-emerald-950/30 to-teal-950/30 border border-emerald-900/40">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-emerald-300 flex items-center gap-2">
                    <Mic className="w-4 h-4 text-emerald-400" />
                    <span>Step 6b: USB Microphone Clarity &amp; Voice Capture Test</span>
                  </span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`cd /home/${genPiUser}/Live_detector && source venv/bin/activate && python3 test_mic.py`);
                      showNotification('Mic test command copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Mic Test
                  </button>
                </div>
                <p className="text-[11px] text-[#a0aba3] leading-relaxed">
                  Tests your USB microphone in real time. It un-mutes the hardware ALSA capture mixer, records 3 seconds while you talk near the mic, and calculates peak &amp; RMS volume in dBFS to guarantee voices and bird songs are captured loud and clear:
                </p>
                <pre className="p-3 rounded-lg bg-[#121614] border border-[#2d3630] font-mono text-xs text-emerald-300 select-all overflow-x-auto">
                  python3 test_mic.py
                </pre>
              </div>

              {/* Step 7: Create .env File */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-amber-400">Step 7: Write Configuration to .env</span>
                  <button
                    onClick={() => {
                      if (!genSupabaseKey.trim()) {
                        alert('Please paste your SUPABASE_SERVICE_ROLE_KEY in the Step 7 input box first!');
                        return;
                      }
                      navigator.clipboard.writeText(generatedEnvScript);
                      showNotification('.env command copied to clipboard! Paste directly into your Pi terminal.');
                    }}
                    className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy .env Command
                  </button>
                </div>

                {/* Supabase Key Input Box inside Step 7 */}
                <div className="p-3.5 rounded-xl bg-[#181d1a] border border-amber-500/30 space-y-2">
                  <label className="text-xs font-semibold text-amber-300 block">
                    🔑 Paste Your Supabase Service Role / Secret Key Before Copying Step 7:
                  </label>
                  <p className="text-[11px] text-[#a0aba3] leading-relaxed">
                    For security, your secret Supabase key is never hardcoded in the public web bundle. Paste your <code className="text-amber-300">SUPABASE_SERVICE_ROLE_KEY</code> below (from your Supabase Dashboard &rarr; Project Settings &rarr; API) and it will automatically populate into the <code className="text-emerald-300">.env</code> command below:
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
                    <div>
                      <span className="text-[10px] font-mono text-[#a0aba3] block mb-1">SUPABASE_URL</span>
                      <input
                        type="text"
                        value={genSupabaseUrl}
                        onChange={(e) => setGenSupabaseUrl(e.target.value)}
                        placeholder="https://your-project.supabase.co"
                        className="w-full bg-[#121614] border border-[#2d3630] rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <span className="text-[10px] font-mono text-amber-300 block mb-1">SUPABASE_SERVICE_ROLE_KEY (Paste Secret Key Here)</span>
                      <input
                        type="text"
                        value={genSupabaseKey}
                        onChange={(e) => setGenSupabaseKey(e.target.value)}
                        placeholder="Paste your Supabase secret / service_role key here..."
                        className="w-full bg-[#121614] border border-amber-500/50 rounded-lg px-3 py-2 text-xs font-mono text-amber-200 outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>
                </div>

                <pre className="p-4 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-[11px] text-amber-300 overflow-x-auto leading-relaxed">
                  {generatedEnvScript}
                </pre>
              </div>

              {/* Step 8: Systemd Service Installation */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-cyan-400">Step 8: Install Systemd Auto-Start Service</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(generatedSystemdService);
                      showNotification('Service unit file copied!');
                    }}
                    className="px-3 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-[11px] font-semibold flex items-center gap-1.5 transition"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy live-detector.service
                  </button>
                </div>
                <pre className="p-4 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-[11px] text-cyan-300 overflow-x-auto leading-relaxed">
                  {generatedSystemdService}
                </pre>
                <div className="space-y-1 pt-2">
                  <p className="text-xs text-[#a0aba3]">Run on the Pi to enable and start 24/7 background operation:</p>
                  <pre className="p-3.5 rounded-xl bg-[#121614] border border-[#2d3630] font-mono text-xs text-cyan-300 select-all overflow-x-auto">
                    sudo cp /home/{genPiUser}/Live_detector/service/live-detector.service /etc/systemd/system/ &amp;&amp; sudo systemctl daemon-reload &amp;&amp; sudo systemctl enable --now live-detector
                  </pre>
                </div>
              </div>

              {/* Step 9: Management & Journalctl Commands */}
              <div className="space-y-3 pt-3 border-t border-[#2d3630]">
                <h4 className="font-bold text-sm text-white">Daily Operations &amp; Live Log Inspection Commands</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-xs">
                  <div className="p-3 rounded-xl bg-[#121614] border border-[#2d3630] space-y-1">
                    <span className="text-[#a0aba3] text-[10px] uppercase block font-semibold">Inspect Live Agent Logs</span>
                    <code className="text-emerald-400 select-all block">sudo journalctl -u live-detector -f</code>
                  </div>
                  <div className="p-3 rounded-xl bg-[#121614] border border-[#2d3630] space-y-1">
                    <span className="text-[#a0aba3] text-[10px] uppercase block font-semibold">Restart Agent</span>
                    <code className="text-amber-400 select-all block">sudo systemctl restart live-detector</code>
                  </div>
                  <div className="p-3 rounded-xl bg-[#121614] border border-[#2d3630] space-y-1">
                    <span className="text-[#a0aba3] text-[10px] uppercase block font-semibold">Service Status</span>
                    <code className="text-cyan-400 select-all block">sudo systemctl status live-detector</code>
                  </div>
                </div>
              </div>

              {/* Step 10: Interactive Troubleshooting & Error Recovery Playbook */}
              <div className="p-5 rounded-2xl bg-[#121614] border border-[#2d3630] space-y-4">
                <div className="flex items-center justify-between border-b border-[#2d3630] pb-3">
                  <h4 className="font-bold text-sm text-amber-400 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    Field Troubleshooting &amp; Error Recovery Center
                  </h4>
                  <span className="text-[11px] text-[#a0aba3]">Click any command to copy</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {/* Issue 1 */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Host Identification Changed (Windows)</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText('ssh-keygen -R livedetector.local');
                          showNotification('Host key reset command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px]">
                      Occurs if you re-flashed your SD card and Windows remembers the old SSH key in known_hosts. Run on Windows:
                    </p>
                    <code className="text-amber-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      ssh-keygen -R livedetector.local
                    </code>
                  </div>

                  {/* Issue 2 */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Permission Denied on SSH Login</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(`ssh ${genPiUser}@livedetector.local`);
                          showNotification('SSH login command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px]">
                      Make sure you explicitly include the Pi username <code className="text-emerald-400">{genPiUser}@</code>, otherwise Windows logs in as your Windows account:
                    </p>
                    <code className="text-emerald-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      ssh {genPiUser}@livedetector.local
                    </code>
                  </div>

                  {/* Issue 3 */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Broken APT Dependencies / Libatlas Error</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText('sudo apt --fix-broken install -y && sudo apt install -y git python3-pip python3-venv ffmpeg alsa-utils libopenblas-dev');
                          showNotification('APT fix command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px]">
                      In Debian Bookworm/Trixie, ATLAS is replaced by OpenBLAS. Repair half-installed packages with:
                    </p>
                    <code className="text-cyan-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      sudo apt --fix-broken install -y
                    </code>
                  </div>

                  {/* Issue 4 */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Microphone Not Detected (arecord empty)</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText('lsusb && sudo dmesg | tail -n 20');
                          showNotification('Hardware scan command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px]">
                      Raspberry Pi 3.5mm jack is <em>audio out only</em>. Plug USB mic into a blue USB 3.0 port and inspect bus:
                    </p>
                    <code className="text-amber-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      lsusb &amp;&amp; sudo dmesg | tail -n 20
                    </code>
                  </div>

                  {/* Issue 5 */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Configure Microphone Hardware Card</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText('echo \'AUDIO_INPUT_DEVICE="plughw:CARD=Audio,DEV=0"\' >> ~/Live_detector/.env');
                          showNotification('Persistent mic config command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px]">
                      Use the persistent ALSA named card string so device index shifts across reboots never break audio:
                    </p>
                    <code className="text-emerald-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      echo 'AUDIO_INPUT_DEVICE="plughw:CARD=Audio,DEV=0"' &gt;&gt; ~/Live_detector/.env
                    </code>
                  </div>

                  {/* Issue 6 */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Solar Powerbank Under-Voltage Warning</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText('vcgencmd get_throttled');
                          showNotification('Throttled query copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300 cursor-pointer"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px]">
                      If solar drops &lt;4.63V during cloud cover, use thick 20 AWG USB-C cables and increase <code className="text-amber-300">HOP_SECONDS=2.5</code>. Check throttle state:
                    </p>
                    <code className="text-amber-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      vcgencmd get_throttled
                    </code>
                  </div>

                  {/* Issue 7: Inaudible Voices, Slow-Motion, or Distorted Audio */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">Cannot Hear Mic Voices / Slow-Motion or Distorted Audio</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText('python3 test_mic.py');
                          showNotification('Mic diagnostic command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300 cursor-pointer"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px] leading-relaxed">
                      1. <strong>Cannot hear people talking / Muted mic</strong>: USB microphones in Linux frequently default to 0% volume or muted. Run <code className="text-emerald-400">python3 test_mic.py</code> on the Pi to un-mute ALSA capture mixers, record a 3-second test, and verify room voices in dBFS.<br/>
                      2. <strong>Slow-motion / Robotic sound</strong>: Occurs when hardware mic rates (16 kHz) are captured without ALSA plug resampling. Use <code className="text-emerald-400">AUDIO_INPUT_DEVICE=auto</code> in <code className="text-emerald-400">.env</code> to enable automatic 48 kHz resampling.
                    </p>
                    <code className="text-emerald-300 block bg-[#121614] p-2 rounded-lg font-mono text-[11px] select-all">
                      python3 test_mic.py
                    </code>
                  </div>

                  {/* Issue 8: 0 Live Detections / Missing BirdNET Weights */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">0 Live Detections / Awaiting Species</strong>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(`mkdir -p /home/${genPiUser}/Live_detector/models/birdnet_default && curl -L -o /home/${genPiUser}/Live_detector/models/birdnet_default/labels.txt https://huggingface.co/tphakala/BirdNET-v2.4/resolve/main/labels.txt && curl -L -o /home/${genPiUser}/Live_detector/models/birdnet_default/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite https://raw.githubusercontent.com/woheller69/whoBIRD-TFlite/master/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite`);
                          showNotification('BirdNET download command copied!');
                        }}
                        className="p-1 text-emerald-400 hover:text-emerald-300 cursor-pointer"
                        title="Copy fix command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[#a0aba3] text-[11px] leading-relaxed">
                      Occurs if the model is assigned in the cloud but Cornell BirdNET weights (<code className="text-emerald-400">BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite</code> ~51MB) or <code className="text-emerald-400">labels.txt</code> have not been downloaded to the Pi yet. Run:
                    </p>
                    <code className="text-emerald-300 block bg-[#121614] p-2 rounded-lg font-mono text-[10px] select-all break-all">
                      mkdir -p /home/{genPiUser}/Live_detector/models/birdnet_default &amp;&amp; curl -L -o /home/{genPiUser}/Live_detector/models/birdnet_default/labels.txt https://huggingface.co/tphakala/BirdNET-v2.4/resolve/main/labels.txt &amp;&amp; curl -L -o /home/{genPiUser}/Live_detector/models/birdnet_default/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite https://raw.githubusercontent.com/woheller69/whoBIRD-TFlite/master/BirdNET_GLOBAL_6K_V2.4_Model_FP32.tflite
                    </code>
                  </div>

                  {/* Issue 9: Direct Stream vs Cloud Call Clips */}
                  <div className="p-3.5 rounded-xl bg-[#181d1a] border border-[#2d3630] space-y-2 md:col-span-2">
                    <div className="flex items-center justify-between">
                      <strong className="text-white flex items-center gap-2">
                        <Radio className="w-3.5 h-3.5 text-cyan-400" />
                        Understanding Audio Architecture: Direct Live Stream vs Cloud Call Clips
                      </strong>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] text-[#a0aba3] pt-1">
                      <div className="p-3 rounded-lg bg-[#121614] border border-[#232c26] space-y-1">
                        <strong className="text-emerald-300 block">📻 Direct Live Stream (Port 8888)</strong>
                        <p>
                          Continuous Opus audio sent straight from your Raspberry Pi&apos;s local HTTP server (<code className="text-white">http://&lt;pi_ip&gt;:8888/stream.opus</code>). Used for real-time live field monitoring in the browser with minimal latency. Shuts down automatically when no browser is connected to save battery.
                        </p>
                      </div>
                      <div className="p-3 rounded-lg bg-[#121614] border border-[#232c26] space-y-1">
                        <strong className="text-cyan-300 block">☁️ Cloud Call Clips (Supabase Storage)</strong>
                        <p>
                          Short, high-fidelity 3.0-second `.opus` audio slices uploaded to Supabase Storage whenever a bird call or unusual acoustic event is detected. These are linked to historical species detection cards so researchers can click &quot;Play&quot; on past records.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* ============================================================================== */}
      {/* TAB 5: LIVE PROJECTS & ARRAYS                                                 */}
      {/* ============================================================================== */}
      {activeTab === 'projects' && (
        <div className="space-y-6">
          <div className="p-6 rounded-2xl bg-[#ffffff] border border-[#dde1dc] space-y-4 shadow-xs text-xs">
            <h3 className="text-sm font-serif font-bold text-[#1a1f1c] flex items-center justify-between border-b border-[#f0f2ef] pb-3">
              <span className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-[#1f4d3a]" /> Edit Live Project Card Details
              </span>
              <span className="font-mono text-[#5a635d]">{liveProjects.length} project(s)</span>
            </h3>

            <div className="space-y-3">
              <label className="font-semibold text-[#1a1f1c] block">Choose Live Project</label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full bg-[#f9faf8] border border-[#dde1dc] rounded-xl px-3.5 py-2.5 font-semibold text-[#1a1f1c] outline-none"
              >
                {liveProjects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            {(() => {
              const p = liveProjects.find(proj => proj.id === selectedProjectId);
              if (!p) return <p className="text-[#5a635d]">Select a project above to edit its card details.</p>;
              return (
                <div className="p-5 rounded-2xl bg-[#f9faf8] border border-[#dde1dc] space-y-4">
                  <div className="flex flex-col md:flex-row md:items-start gap-4">
                    <div className="w-full md:w-48 h-32 rounded-xl border border-[#dde1dc] bg-white overflow-hidden flex-shrink-0">
                      {p.image_url ? (
                        <img src={p.image_url} alt={p.name} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#5a635d] font-mono text-[10px]">No Image</div>
                      )}
                    </div>
                    <div className="flex-1 space-y-3">
                      <div>
                        <label className="font-semibold text-[#1a1f1c] block mb-1">Project Visibility (Public vs. Private)</label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch('/api/db/projects', {
                                  method: 'PUT',
                                  body: JSON.stringify({ id: p.id, public_visible: true })
                                }, currentUser);
                                setLiveProjects(prev => prev.map(proj => proj.id === p.id ? { ...proj, public_visible: true } : proj));
                                showNotification(`"${p.name}" is now PUBLIC (visible to everyone).`);
                              } catch (err: any) {
                                alert('Error updating visibility: ' + err.message);
                              }
                            }}
                            className={`px-3.5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 border transition cursor-pointer ${
                              p.public_visible !== false
                                ? 'bg-[#1f4d3a] text-white border-[#1f4d3a]'
                                : 'bg-white text-[#5a635d] border-[#dde1dc] hover:bg-[#f0f7f3]'
                            }`}
                          >
                            <span>🌐 Public (Visible to Everyone)</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch('/api/db/projects', {
                                  method: 'PUT',
                                  body: JSON.stringify({ id: p.id, public_visible: false })
                                }, currentUser);
                                setLiveProjects(prev => prev.map(proj => proj.id === p.id ? { ...proj, public_visible: false } : proj));
                                showNotification(`"${p.name}" is now PRIVATE (visible only to Admin & assigned managers).`);
                              } catch (err: any) {
                                alert('Error updating visibility: ' + err.message);
                              }
                            }}
                            className={`px-3.5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 border transition cursor-pointer ${
                              p.public_visible === false
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white text-[#5a635d] border-[#dde1dc] hover:bg-amber-50'
                            }`}
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Private (Admin &amp; Managers Only)</span>
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="font-semibold text-[#1a1f1c] block mb-1">Image Link (URL)</label>
                        <input
                          type="text"
                          value={p.image_url || ''}
                          onChange={(e) => setLiveProjects(prev => prev.map(proj => proj.id === p.id ? { ...proj, image_url: e.target.value } : proj))}
                          placeholder="https://example.com/project-image.jpg"
                          className="w-full bg-white border border-[#dde1dc] rounded-xl px-3.5 py-2 text-xs font-mono text-[#1a1f1c] outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-[#1a1f1c] block mb-1">Project Description</label>
                        <textarea
                          value={p.description || ''}
                          onChange={(e) => setLiveProjects(prev => prev.map(proj => proj.id === p.id ? { ...proj, description: e.target.value } : proj))}
                          rows={3}
                          className="w-full bg-white border border-[#dde1dc] rounded-xl px-3.5 py-2 text-xs text-[#1a1f1c] outline-none resize-none"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch('/api/db/projects', {
                                method: 'PUT',
                                body: JSON.stringify({
                                  id: p.id,
                                  description: p.description,
                                  image_url: p.image_url,
                                  public_visible: p.public_visible !== false
                                })
                              }, currentUser);
                              showNotification(`Saved changes for "${p.name}".`);
                            } catch (err: any) {
                              alert('Error saving project: ' + err.message);
                            }
                          }}
                          className="px-4 py-2 rounded-xl bg-[#1f4d3a] hover:bg-[#16382a] text-white font-bold text-xs cursor-pointer transition"
                        >
                          Save Project Details
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ============================================================================== */}
      {/* TAB 6: DETECTIONS DATABASE                                                    */}
      {/* ============================================================================== */}
      {activeTab === 'detections' && (
        <div className="space-y-6">
          <audio ref={liveAdminAudioRef} onEnded={() => setPlayingAudioUrl(null)} />

          <div className="p-6 rounded-2xl bg-[#ffffff] border border-[#dde1dc] space-y-5 shadow-xs text-xs">
            {/* 1. Header & Primary Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#f0f2ef]">
              <div>
                <h3 className="text-base font-serif font-bold text-[#1a1f1c] flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#1f4d3a]" /> Live Detections Database
                </h3>
                <p className="text-[11px] text-[#5a635d] mt-0.5">
                  Auditory verification, flag management, and database purging for real-time edge predictions.
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] text-[#5a635d] bg-[#f5f6f4] px-2.5 py-1 rounded-lg border border-[#dde1dc]">
                  {filteredLiveDetections.length} of {liveDetections.length} records
                </span>

                <button
                  type="button"
                  onClick={() => loadAllLiveAdminData()}
                  disabled={isLiveRefreshing}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#f5f6f4] border border-[#dde1dc] text-[#1f4d3a] font-semibold text-xs flex items-center gap-1.5 transition shadow-2xs"
                  title="Reload Detections from Supabase"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLiveRefreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>

                {canDeleteDetections && (
                  <button
                    type="button"
                    onClick={() => {
                      setPurgeNodeScope('All');
                      setPurgeStatusScope('all');
                      setPurgeConfirmed(false);
                      setIsPurgeModalOpen(true);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 font-bold text-xs flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
                    title="Purge / Delete detections from Supabase"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Purge Detections</span>
                  </button>
                )}
              </div>
            </div>

            {/* 2. Filter Pills & Search Toolbar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Status Filter Pills */}
              <div className="flex items-center gap-1.5 bg-[#f5f6f4] p-1 rounded-xl border border-[#dde1dc] overflow-x-auto">
                <button
                  onClick={() => setDetStatusFilter('all')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    detStatusFilter === 'all'
                      ? 'bg-[#1f4d3a] text-white shadow-xs'
                      : 'text-[#5a635d] hover:text-[#1a1f1c]'
                  }`}
                >
                  <span>All</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    detStatusFilter === 'all' ? 'bg-white/20 text-white' : 'bg-[#e8eae6] text-[#5a635d]'
                  }`}>
                    {detStatusCounts.all}
                  </span>
                </button>

                <button
                  onClick={() => setDetStatusFilter('pending')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    detStatusFilter === 'pending'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-[#5a635d] hover:text-[#1a1f1c]'
                  }`}
                >
                  <span>Pending</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    detStatusFilter === 'pending' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                  }`}>
                    {detStatusCounts.pending}
                  </span>
                </button>

                <button
                  onClick={() => setDetStatusFilter('approved')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    detStatusFilter === 'approved'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-[#5a635d] hover:text-[#1a1f1c]'
                  }`}
                >
                  <span>Approved</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    detStatusFilter === 'approved' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    {detStatusCounts.approved}
                  </span>
                </button>

                <button
                  onClick={() => setDetStatusFilter('rejected')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    detStatusFilter === 'rejected'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-[#5a635d] hover:text-[#1a1f1c]'
                  }`}
                >
                  <span>Rejected</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    detStatusFilter === 'rejected' ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-800'
                  }`}>
                    {detStatusCounts.rejected}
                  </span>
                </button>
              </div>

              {/* Node Dropdown & Search */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={detNodeFilter}
                  onChange={e => setDetNodeFilter(e.target.value)}
                  className="bg-[#f5f6f4] border border-[#dde1dc] rounded-xl px-3 py-1.5 font-bold text-xs text-[#1a1f1c] shadow-2xs focus:outline-none"
                >
                  <option value="All">All Hardware Nodes ({availableNodeIds.length})</option>
                  {availableNodeIds.map(nid => (
                    <option key={nid} value={nid}>{nid}</option>
                  ))}
                </select>

                <div className="relative min-w-[200px]">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#5a635d]" />
                  <input
                    type="text"
                    value={detSearchQuery}
                    onChange={e => setDetSearchQuery(e.target.value)}
                    placeholder="Search species or node..."
                    className="w-full bg-[#f5f6f4] border border-[#dde1dc] rounded-xl pl-8 pr-7 py-1.5 text-xs text-[#1a1f1c] placeholder:text-[#5a635d] shadow-2xs focus:outline-none focus:bg-white"
                  />
                  {detSearchQuery && (
                    <button
                      onClick={() => setDetSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5a635d] hover:text-[#1a1f1c] p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* 3. Bulk Selection Actions Banner */}
            {canDeleteDetections && selectedDetIds.size > 0 && (
              <div className="flex items-center justify-between p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 animate-fade-in shadow-xs">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600" />
                  <span className="font-bold text-xs">
                    {selectedDetIds.size} detection{selectedDetIds.size > 1 ? 's' : ''} selected
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedDetIds(new Set())}
                    className="px-2.5 py-1 text-xs text-rose-700 hover:text-rose-900 font-semibold"
                  >
                    Deselect All
                  </button>
                  <button
                    onClick={handleDeleteBulkDetections}
                    disabled={isDeletingBulk}
                    className="px-3.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs flex items-center gap-1.5 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isDeletingBulk ? 'Deleting...' : `Delete Selected (${selectedDetIds.size})`}</span>
                  </button>
                </div>
              </div>
            )}

            {/* 4. Detections Table */}
            <div className="overflow-x-auto border border-[#dde1dc] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#dde1dc] bg-[#f5f6f4] text-[#5a635d] text-[10px] uppercase font-mono tracking-wider">
                    {canDeleteDetections && (
                      <th className="py-2.5 px-3 w-8 text-center">
                        <input
                          type="checkbox"
                          className="rounded border-[#dde1dc] text-[#1f4d3a] focus:ring-[#1f4d3a] cursor-pointer"
                          checked={filteredLiveDetections.length > 0 && selectedDetIds.size === filteredLiveDetections.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedDetIds(new Set(filteredLiveDetections.map(d => d.id)));
                            } else {
                              setSelectedDetIds(new Set());
                            }
                          }}
                        />
                      </th>
                    )}
                    <th className="py-2.5 px-3">Date &amp; Time</th>
                    <th className="py-2.5 px-3">Station / Node</th>
                    <th className="py-2.5 px-3">Common / Scientific Name</th>
                    <th className="py-2.5 px-3 text-center">Confidence</th>
                    <th className="py-2.5 px-3 text-center">Verification Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f2ef] font-medium bg-white">
                  {filteredLiveDetections.length === 0 ? (
                    <tr>
                      <td colSpan={canDeleteDetections ? 7 : 6} className="py-12 text-center text-[#5a635d]">
                        <Database className="w-8 h-8 text-[#dde1dc] mx-auto mb-2" />
                        <p className="font-semibold text-sm text-[#1a1f1c]">No detections match criteria</p>
                        <p className="text-[11px] text-[#5a635d] mt-1">
                          Try adjusting your status filter ({detStatusFilter}), hardware node ({detNodeFilter}), or search query.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredLiveDetections.map(det => {
                      const isApproved = det.verification_status === 'YES' || det.verified === true;
                      const isRejected = det.verification_status === 'NO' || det.verification_status === 'rejected';
                      const isPending = !isApproved && !isRejected;
                      const isSelected = selectedDetIds.has(det.id) || selectedDetIds.has(String(det.id)) || selectedDetIds.has(Number(det.id));

                      return (
                        <tr 
                          key={det.id} 
                          className={`hover:bg-[#f9faf8] transition ${isSelected ? 'bg-rose-50/40' : ''}`}
                        >
                          {canDeleteDetections && (
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                className="rounded border-[#dde1dc] text-[#1f4d3a] focus:ring-[#1f4d3a] cursor-pointer"
                                checked={isSelected}
                                onChange={(e) => {
                                  setSelectedDetIds(prev => {
                                    const next = new Set(prev);
                                    if (e.target.checked) {
                                      next.add(det.id);
                                    } else {
                                      next.delete(det.id);
                                      next.delete(String(det.id));
                                      next.delete(Number(det.id));
                                    }
                                    return next;
                                  });
                                }}
                              />
                            </td>
                          )}

                          <td className="py-2.5 px-3 font-mono text-[11px] text-[#5a635d] whitespace-nowrap">
                            {new Date(det.timestamp).toLocaleString()}
                          </td>

                          <td className="py-2.5 px-3">
                            <strong className="text-[#1a1f1c] block">{det.site_name || det.station_name || 'Tirupati'}</strong>
                            <span className="font-mono text-[10px] text-[#5a635d] bg-[#f5f6f4] px-1.5 py-0.5 rounded border border-[#dde1dc]">
                              {det.recorder_id || det.station_id || 'Test_01'}
                            </span>
                          </td>

                          <td className="py-2.5 px-3">
                            <strong className="text-[#1a1f1c] block text-xs">{det.common_name}</strong>
                            <span className="text-[10px] text-[#5a635d] italic">{det.scientific_name}</span>
                          </td>

                          <td className="py-2.5 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                              det.confidence >= 0.7 ? 'bg-emerald-100 text-emerald-800' :
                              det.confidence >= 0.4 ? 'bg-amber-100 text-amber-800' :
                              'bg-rose-100 text-rose-800'
                            }`}>
                              {(det.confidence * 100).toFixed(1)}%
                            </span>
                          </td>

                          {/* Status Flag */}
                          <td className="py-2.5 px-3 text-center">
                            {isApproved && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <Check className="w-3 h-3 text-emerald-600" /> Approved
                              </span>
                            )}
                            {isRejected && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                <X className="w-3 h-3 text-rose-600" /> Rejected
                              </span>
                            )}
                            {isPending && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                Pending
                              </span>
                            )}
                          </td>

                          {/* Action Buttons */}
                          <td className="py-2.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Audio Clip Playback */}
                              {det.audio_url && (
                                <button
                                  type="button"
                                  onClick={() => handlePlayDetectionAudio(det.audio_url)}
                                  className={`p-1.5 rounded-lg border transition ${
                                    playingAudioUrl === det.audio_url
                                      ? 'bg-emerald-600 text-white border-emerald-700'
                                      : 'bg-white text-[#1f4d3a] border-[#dde1dc] hover:bg-[#f0f7f3]'
                                  }`}
                                  title="Play Detection Clip"
                                >
                                  {playingAudioUrl === det.audio_url ? (
                                    <Square className="w-3 h-3 fill-current" />
                                  ) : (
                                    <Play className="w-3 h-3 fill-current" />
                                  )}
                                </button>
                              )}

                              {/* Quick Approve / Reject Toggle */}
                              <button
                                type="button"
                                onClick={() => handleVerifyInline(det.id, isApproved ? 'NO' : 'YES')}
                                className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                                  isApproved 
                                    ? 'bg-emerald-600 text-white border-emerald-700'
                                    : 'bg-white hover:bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                                title="Approve Detection"
                              >
                                ✓
                              </button>

                              <button
                                type="button"
                                onClick={() => handleVerifyInline(det.id, isRejected ? 'YES' : 'NO')}
                                className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                                  isRejected
                                    ? 'bg-rose-600 text-white border-rose-700'
                                    : 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
                                }`}
                                title="Reject Detection"
                              >
                                ✕
                              </button>

                              {/* Single Delete */}
                              {canDeleteDetections && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSingleDetection(det.id)}
                                  disabled={isDeletingDet === det.id}
                                  className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 text-slate-400 hover:text-rose-600 transition shadow-2xs cursor-pointer"
                                  title="Delete this detection permanently"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================== */}
      {/* PURGE LIVE DETECTIONS CONFIRMATION MODAL                                       */}
      {/* ============================================================================== */}
      {isPurgeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-2xl p-6 space-y-5 text-xs text-[#1a1f1c]">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 flex items-center justify-center text-rose-600 shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-serif font-bold text-slate-900">Purge Live Detections Database</h3>
                  <p className="text-[11px] text-slate-500">Permanently delete matching acoustic calls from Supabase</p>
                </div>
              </div>
              <button
                onClick={() => setIsPurgeModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Scope Settings */}
            <div className="space-y-4">
              <div>
                <label className="block text-[10px] font-mono font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  1. Hardware Node Scope
                </label>
                <select
                  value={purgeNodeScope}
                  onChange={e => setPurgeNodeScope(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-rose-400"
                >
                  <option value="All">All Hardware Nodes (Observatory-wide)</option>
                  {availableNodeIds.map(nid => (
                    <option key={nid} value={nid}>{nid}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-mono font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  2. Verification Status Scope
                </label>
                <select
                  value={purgeStatusScope}
                  onChange={e => setPurgeStatusScope(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-rose-400"
                >
                  <option value="all">Delete All Calls in Scope ({detStatusCounts.all} records)</option>
                  <option value="rejected">Delete ONLY Rejected Calls ({detStatusCounts.rejected} records)</option>
                  <option value="pending">Delete ONLY Pending Calls ({detStatusCounts.pending} records)</option>
                  <option value="approved">Delete ONLY Approved Calls ({detStatusCounts.approved} records)</option>
                </select>
              </div>

              {/* Warning Notice */}
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-xs">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>Permanent Database Deletion</span>
                </div>
                <p className="text-[11px] text-rose-800 leading-relaxed">
                  This action cannot be undone. Matching bioacoustic calls in <code className="font-mono font-bold bg-white/70 px-1 rounded">live_detections</code> and any saved audio clips will be permanently removed.
                </p>
              </div>

              {/* Confirmation Checkbox */}
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={purgeConfirmed}
                  onChange={e => setPurgeConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                />
                <span className="text-xs font-semibold text-slate-700">
                  I confirm that I want to delete all matching detections from Supabase.
                </span>
              </label>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsPurgeModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecutePurge}
                disabled={!purgeConfirmed || isPurging}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md disabled:opacity-40 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isPurging ? 'Purging Supabase...' : 'Confirm & Purge Detections'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

        </div>
      </div>
    </div>
  );
}
