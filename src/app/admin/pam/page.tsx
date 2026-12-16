'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Database, 
  Upload, 
  FileSpreadsheet, 
  FolderPlus, 
  MapPin, 
  CheckCircle2, 
  AlertCircle, 
  Search, 
  Edit2, 
  Layers, 
  Trash2,
  Bird,
  X,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Eye,
  Download,
  Globe,
  Lock,
  Bell,
  RotateCcw,
  Clock,
  ShieldAlert,
  PanelLeftOpen,
  PanelLeftClose,
  Loader2
} from 'lucide-react';
import { useRole } from '@/components/layout/RoleContext';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiClient';
import { AdminNavTabs } from '@/components/admin/AdminNavTabs';
import { ShapefileUploadField } from '@/components/admin/ShapefileUploadField';
import { ParsedShapefileResult } from '@/lib/shapefileParser';
import { getProjectTypeStyle, formatProjectTypeLabel } from '@/lib/projectCategory';
import { normalizeProjectId } from '@/lib/projectId';

interface ProjectItem {
  id: string;
  title: string;
  type?: string;
  projectCategory?: string;
  tag: string;
  collaboration: string;
  description: string;
  image: string;
  publicVisible: boolean;
}

interface SiteItem {
  id: string;
  uniqueSiteId?: string;
  projectId: string;
  name: string;
  elevation: string;
  status: string;
  latitude?: number;
  longitude?: number;
  expectedFiles?: number;
  recorderId?: string;
  recorderRegistryId?: string;
  source: 'Lantana' | 'common';
}

const mapDbProjectToItem = (p: any): ProjectItem => ({
  id: p.id,
  type: p.project_type || 'PAM',
  projectCategory: p.project_category || (p.project_type === 'Lantana' ? 'restoration' : 'long-term observatory'),
  title: p.name || p.title || p.id,
  tag: p.project_category || 'Bioacoustic Survey',
  collaboration: p.organization || 'IISER Tirupati Bird Lab',
  description: String(p.description || '').replace(/^<!--PRIVATE-->\s*/, ''),
  image: p.image_url || '',
  publicVisible: p.public_visible !== false && !String(p.description || '').startsWith('<!--PRIVATE-->')
});

const mapDbSiteToItem = (s: any): SiteItem => {
  const idParts = String(s.id || '').split('_');
  const derivedRecorderId = idParts.length >= 3 ? idParts.slice(2).join('_') : (s.recorder_id || '');
  return {
    id: String(s.id),
    uniqueSiteId: s.unique_site_id ? String(s.unique_site_id) : undefined,
    projectId: s.project_id,
    name: s.name,
    elevation: s.elevation || '',
    status: s.status || 'Active',
    latitude: s.latitude != null ? Number(s.latitude) : undefined,
    longitude: s.longitude != null ? Number(s.longitude) : undefined,
    expectedFiles: s.expected_files || 0,
    recorderId: s.recorder_id || derivedRecorderId,
    source: 'common'
  };
};

export default function PamAdminPage() {
  const { currentRole, currentUser, canManageProject } = useRole();

  // Active Tab: 'upload' | 'projects' | 'shapefiles' | 'species' | 'detections' | 'notifications' | 'recycle_bin'
  const [activeTab, setActiveTab] = useState<'upload' | 'projects' | 'shapefiles' | 'species' | 'detections' | 'notifications' | 'recycle_bin'>('upload');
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
  
  // Notifications & Recycle Bin States
  const [notificationsList, setNotificationsList] = useState<any[]>([]);
  const [isNotificationsLoading, setIsNotificationsLoading] = useState(false);
  const [recycleBinList, setRecycleBinList] = useState<any[]>([]);
  const [isRecycleBinLoading, setIsRecycleBinLoading] = useState(false);
  const [restoringBinId, setRestoringBinId] = useState<string | null>(null);
  const [purgingBinId, setPurgingBinId] = useState<string | null>(null);
  
  // Loading states for data ingestion
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadingFileName, setUploadingFileName] = useState('');

  // 1. Batch Upload States
  const [selectedUploadProjectType, setSelectedUploadProjectType] = useState<'Lantana' | 'Common'>('Common');
  const [selectedUploadProjId, setSelectedUploadProjId] = useState<string>('');
  const [selectedUploadSiteId, setSelectedUploadSiteId] = useState<string>('');
  const [selectedUploadRecorderId, setSelectedUploadRecorderId] = useState<string>('');
  const [isCustomUploadRecorder, setIsCustomUploadRecorder] = useState(false);
  const [customUploadRecorderId, setCustomUploadRecorderId] = useState('');
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [parsedSiteCode, setParsedSiteCode] = useState<string>('');
  const [csvSiteAction, setCsvSiteAction] = useState<'existing' | 'create'>('existing');
  
  // Inline CSV site creation states
  const [csvNewSiteName, setCsvNewSiteName] = useState('');
  const [csvNewSiteElev, setCsvNewSiteElev] = useState('');
  const [csvNewSiteLat, setCsvNewSiteLat] = useState<number | ''>('');
  const [csvNewSiteLng, setCsvNewSiteLng] = useState<number | ''>('');

  // 2. Projects & Sites Management States
  const [projectsList, setProjectsList] = useState<ProjectItem[]>([]);
  const [sitesList, setSitesList] = useState<SiteItem[]>([]);
  const [lantanaSitesList, setlantanaSitesList] = useState<any[]>([]);
  const [allSpeciesList, setAllSpeciesList] = useState<any[]>([]);

  const permittedProjectIds = useMemo(() => {
    if (currentRole === 'Admin') return new Set(projectsList.map(p => p.id));
    const assignedProjSet = new Set((currentUser?.assignedProjects || []).map((x: string) => String(x).toLowerCase().trim()).filter(Boolean));
    const assignedSiteSet = new Set((currentUser?.assignedSites || []).map((x: string) => String(x).toLowerCase().trim()).filter(Boolean));

    if (currentRole === 'Project Manager') {
      return new Set(
        projectsList
          .filter(p => assignedProjSet.has(String(p.id).toLowerCase()) || assignedProjSet.has(String(p.title).toLowerCase()))
          .map(p => p.id)
      );
    }
    if (currentRole === 'Site Manager') {
      const set = new Set<string>();
      projectsList.forEach(p => {
        if (assignedProjSet.has(String(p.id).toLowerCase()) || assignedProjSet.has(String(p.title).toLowerCase())) {
          set.add(p.id);
        }
      });
      sitesList.forEach(s => {
        const cands = [s.id, s.uniqueSiteId, s.name].map(v => String(v || '').toLowerCase().trim()).filter(Boolean);
        if (cands.some(c => assignedSiteSet.has(c))) set.add(s.projectId);
      });
      lantanaSitesList.forEach(s => {
        const cands = [s.id, s.site_name].map(v => String(v || '').toLowerCase().trim()).filter(Boolean);
        if (cands.some(c => assignedSiteSet.has(c))) set.add(s.project_id || String(s.id).split('_')[0]);
      });
      return set;
    }
    return new Set<string>();
  }, [currentRole, currentUser, projectsList, sitesList, lantanaSitesList]);

  const permittedSiteIds = useMemo(() => {
    if (currentRole === 'Admin') return new Set(sitesList.map(s => s.id).concat(lantanaSitesList.map(s => s.id)));
    if (currentRole === 'Project Manager') {
      const set = new Set<string>();
      sitesList.forEach(s => { if (permittedProjectIds.has(s.projectId)) set.add(s.id); });
      lantanaSitesList.forEach(s => {
        const projId = s.project_id || String(s.id).split('_')[0];
        if (permittedProjectIds.has(projId)) set.add(s.id);
      });
      return set;
    }
    if (currentRole === 'Site Manager') {
      const assigned = new Set((currentUser?.assignedSites || []).map((x: string) => x.toLowerCase().trim()));
      const set = new Set<string>();
      sitesList.forEach(s => {
        const cands = [s.id, s.uniqueSiteId, s.name].map(v => String(v || '').toLowerCase().trim()).filter(Boolean);
        if (cands.some(c => assigned.has(c))) set.add(String(s.id));
      });
      lantanaSitesList.forEach(s => {
        const cands = [s.id, s.site_name].map(v => String(v || '').toLowerCase().trim()).filter(Boolean);
        if (cands.some(c => assigned.has(c))) set.add(String(s.id));
      });
      return set;
    }
    return new Set<string>();
  }, [currentRole, currentUser, sitesList, lantanaSitesList, permittedProjectIds]);
  
  // Hierarchical filtering states
  const [selectedProjectType, setSelectedProjectType] = useState<'Lantana' | 'Common'>('Lantana');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');

  // 3. Species Ecology Curator States
  const [speciesEcologyList, setSpeciesEcologyList] = useState<any[]>([]);
  const [unmappedSpecies, setUnmappedSpecies] = useState<string[]>([]);
  const [speciesScopeTab, setSpeciesScopeTab] = useState<'lantana_sites' | 'common_sites'>('lantana_sites');

  // Form for New Species Trait Entry
  const [newSciName, setNewSciName] = useState('');
  const [newComName, setNewComName] = useState('');
  const [newIucn, setNewIucn] = useState('LC');
  const [newGuild, setNewGuild] = useState('Insectivore');
  const [newHabitat, setNewHabitat] = useState('Shola Forest / Canopy');
  const [newStratum, setNewStratum] = useState('High canopy');
  const [newEndemic, setNewEndemic] = useState('Western Ghats Endemic');
  const [newImgLink, setNewImgLink] = useState('');
  const [newAudioLink, setNewAudioLink] = useState('');
  const [isUploadingAudio, setIsUploadingAudio] = useState(false);

  // 4. Detections Data Management States
  const [detectionsTabScope, setDetectionsTabScope] = useState<'Lantana' | 'Common'>('Lantana');
  const [pamDetectionsList, setPamDetectionsList] = useState<any[]>([]);
  
  const [pamSelectedProject, setPamSelectedProject] = useState('Select Project');
  const [pamSelectedSite, setPamSelectedSite] = useState('Select Site');
  const [pamSelectedRecorder, setPamSelectedRecorder] = useState('All');
  const [availableCommonRecorders, setAvailableCommonRecorders] = useState<string[]>([]);
  const [isRecordersLoading, setIsRecordersLoading] = useState(false);
  const [isDetectionsLoading, setIsDetectionsLoading] = useState(false);
  const [selectedDetectionIds, setSelectedDetectionIds] = useState<Set<number>>(new Set());
  const [detectionPage, setDetectionPage] = useState(0);
  const [detectionPageSize, setDetectionPageSize] = useState(500);
  const [pamSearchSpecies, setPamSearchSpecies] = useState('');
  const [hasMoreDetections, setHasMoreDetections] = useState(false);
  type PamSortColumn = 'date' | 'species' | 'confidence';
  const [pamSortColumn, setPamSortColumn] = useState<PamSortColumn>('date');
  const [pamSortDesc, setPamSortDesc] = useState(true);

  // Delete all detections state
  const [isDeleteAllModalOpen, setIsDeleteAllModalOpen] = useState(false);
  const [deleteAllScope, setDeleteAllScope] = useState<'recorder' | 'site'>('recorder');
  const [deleteAllConfirmed, setDeleteAllConfirmed] = useState(false);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [siteToDeleteDetections, setSiteToDeleteDetections] = useState<SiteItem | null>(null);

  // 5. Shapefiles Manager States
  const [shapefilesList, setShapefilesList] = useState<any[]>([]);
  const [isShapefilesLoading, setIsShapefilesLoading] = useState(false);
  const [shapefileFilterProject, setShapefileFilterProject] = useState<string>('ALL');
  const [shapefileFilterScope, setShapefileFilterScope] = useState<'ALL' | 'project' | 'site'>('ALL');
  const [shapefileSearchQuery, setShapefileSearchQuery] = useState('');
  const [deletingShapefileId, setDeletingShapefileId] = useState<string | null>(null);
  const [inspectingShapefile, setInspectingShapefile] = useState<any | null>(null);
  const [inspectGeoJson, setInspectGeoJson] = useState<any | null>(null);
  const [isInspectLoading, setIsInspectLoading] = useState(false);
  const [shapefileToDelete, setShapefileToDelete] = useState<any | null>(null);
  const [isDeletingShapefile, setIsDeletingShapefile] = useState(false);

  // New Shapefile Upload in Shapefiles Manager
  const [isUploadShapefileOpen, setIsUploadShapefileOpen] = useState(false);
  const [uploadShapefileProjId, setUploadShapefileProjId] = useState('');
  const [uploadShapefileType, setUploadShapefileType] = useState<'project' | 'site'>('project');
  const [uploadShapefileSiteId, setUploadShapefileSiteId] = useState('');
  const [uploadShapefileName, setUploadShapefileName] = useState('');
  const [uploadShapefileHabitat, setUploadShapefileHabitat] = useState<'common' | 'LC' | 'LI' | 'CS' | 'live'>('common');
  const [uploadShapefileResult, setUploadShapefileResult] = useState<ParsedShapefileResult | null>(null);
  const [isSavingShapefile, setIsSavingShapefile] = useState(false);

  const scopedProjects = useMemo(() => {
    const base = detectionsTabScope === 'Lantana'
      ? projectsList.filter(p => p.type === 'Lantana')
      : projectsList.filter(p => p.type === 'PAM');
    return base.filter(p => permittedProjectIds.has(p.id));
  }, [projectsList, detectionsTabScope, permittedProjectIds]);

  const scopedSites = useMemo(() => {
    if (pamSelectedProject === 'Select Project') return [];
    
    if (detectionsTabScope === 'Lantana') {
      const filtered = lantanaSitesList.filter(s => s.project_id === pamSelectedProject && permittedSiteIds.has(s.id));
      const uniqueSites = [];
      const seenNames = new Set();
      for (const s of filtered) {
        if (!seenNames.has(s.site_name)) {
          seenNames.add(s.site_name);
          uniqueSites.push({
            id: s.site_name,
            name: s.site_name,
            projectId: s.project_id
          });
        }
      }
      return uniqueSites;
    } else {
      // Deduplicate common PAM sites by name so multi-recorder sites (e.g. 27TH_MILE with REC_01..08)
      // appear as a single clean site entry in the dropdown
      const filtered = sitesList.filter(s => s.projectId === pamSelectedProject && permittedSiteIds.has(s.id));
      const uniqueSites = [];
      const seenNames = new Set();
      for (const s of filtered) {
        if (!seenNames.has(s.name)) {
          seenNames.add(s.name);
          uniqueSites.push({
            id: s.name,
            name: s.name,
            projectId: s.projectId
          });
        }
      }
      return uniqueSites;
    }
  }, [sitesList, lantanaSitesList, detectionsTabScope, pamSelectedProject, permittedSiteIds]);

  const filteredPamDetections = useMemo(() => {
    let result = [...pamDetectionsList];
    
    result.sort((a, b) => {
      let cmp = 0;
      if (pamSortColumn === 'date') {
        const timeStrA = a.date && a.time ? `${a.date}T${a.time}` : (a.created_at || '0');
        const timeStrB = b.date && b.time ? `${b.date}T${b.time}` : (b.created_at || '0');
        const da = new Date(timeStrA).getTime();
        const db = new Date(timeStrB).getTime();
        cmp = da - db;
      } else if (pamSortColumn === 'species') {
        const speciesA = (a.common_name || a.scientific_name || '').toLowerCase();
        const speciesB = (b.common_name || b.scientific_name || '').toLowerCase();
        cmp = speciesA.localeCompare(speciesB);
      } else if (pamSortColumn === 'confidence') {
        const confA = a.confidence ?? a.threshold ?? 0;
        const confB = b.confidence ?? b.threshold ?? 0;
        cmp = confA - confB;
      }
      return pamSortDesc ? -cmp : cmp;
    });
    return result;
  }, [pamDetectionsList, pamSortColumn, pamSortDesc]);

  useEffect(() => {
    async function fetchCommonRecorders() {
      if (detectionsTabScope === 'Lantana') return;
      if (pamSelectedSite === 'Select Site') {
        setAvailableCommonRecorders([]);
        return;
      }
      
      setIsRecordersLoading(true);
      const siteItem = scopedSites.find(s => s.id === pamSelectedSite || s.name === pamSelectedSite);
      if (!siteItem) {
        setIsRecordersLoading(false);
        return;
      }

      // Collect recorders from registered sites list and pam_detections
      let allRecorders = new Set<string>();

      // 1. Immediately include all registered hardware recorder IDs for this site
      sitesList
        .filter(s => s.projectId === pamSelectedProject && s.name === siteItem.name)
        .forEach(s => {
          if (s.recorderId) allRecorders.add(s.recorderId);
        });

      // 2. Query distinct recorders from pam_detections for this site pk
      if (siteItem.id) {
        try {
          const { data: recData } = await supabase
            .from('pam_detections')
            .select('recorder_id')
            .eq('site_pk', siteItem.id)
            .limit(100);
          if (recData) {
            recData.forEach(d => { if (d.recorder_id) allRecorders.add(d.recorder_id); });
          }
        } catch (e) {
          // ignore
        }
      }
      
      setAvailableCommonRecorders(Array.from(allRecorders).sort());
      setIsRecordersLoading(false);
    }
    
    fetchCommonRecorders();
  }, [pamSelectedSite, scopedSites, detectionsTabScope]);

  const availableRecorders = useMemo(() => {
    if (pamSelectedSite === 'Select Site') return [];
    
    const siteItem = scopedSites.find(s => s.id === pamSelectedSite || s.name === pamSelectedSite);
    if (!siteItem) return [];

    if (detectionsTabScope === 'Lantana') {
      const records = lantanaSitesList.filter(s => s.site_name === siteItem.name && s.project_id === pamSelectedProject);
      return Array.from(new Set(records.map(s => s.recorder_id))).filter(Boolean).sort();
    } else {
      return availableCommonRecorders;
    }
  }, [pamSelectedSite, scopedSites, lantanaSitesList, detectionsTabScope, pamSelectedProject, availableCommonRecorders]);

  const handleLoadDetections = async (targetPage = 0, customPageSize?: number, customSearch?: string) => {
    if (pamSelectedSite === 'Select Site') return;
    setIsDetectionsLoading(true);
    if (targetPage === 0) {
      setPamDetectionsList([]);
      setSelectedDetectionIds(new Set());
    }
    
    const pageSize = customPageSize || detectionPageSize;
    const searchTerm = (customSearch !== undefined ? customSearch : pamSearchSpecies).trim();
    const table = detectionsTabScope === 'Lantana' ? 'resto_detections' : 'pam_detections';
    const isAllSites = pamSelectedSite === 'ALL_SITES';
    const siteItem = scopedSites.find(s => s.id === pamSelectedSite);
    const siteName = siteItem ? siteItem.name : pamSelectedSite;

    try {
      const baseStart = targetPage * pageSize;
      const baseEnd = baseStart + pageSize - 1;

      const applyFilters = (q: any) => {
        if (isAllSites) {
          if (pamSelectedProject !== 'Select Project') {
            q = q.eq('project_id', pamSelectedProject);
          } else if (scopedSites.length > 0) {
            const sitePks = scopedSites.map(s => Number(s.id)).filter(n => !isNaN(n));
            if (sitePks.length > 0) q = q.in('site_pk', sitePks);
          }
        } else {
          const matchingSiteIds = sitesList
            .filter(s =>
              (pamSelectedProject === 'Select Project' || s.projectId === pamSelectedProject) &&
              (s.name === siteName || (s as any).site_id === siteName || s.id === siteName)
            )
            .map(s => Number(s.id))
            .filter(n => !isNaN(n));
          if (matchingSiteIds.length > 0) {
            q = q.in('site_pk', matchingSiteIds);
          } else if (siteItem && !isNaN(Number(siteItem.id))) {
            q = q.eq('site_pk', Number(siteItem.id));
          }
        }

        if (pamSelectedRecorder !== 'All') {
          q = q.eq('recorder_id', pamSelectedRecorder);
        }
        if (searchTerm) {
          const lowerTerm = searchTerm.toLowerCase();
          const matchingSpeciesIds = allSpeciesList
            .filter((s: any) =>
              (s.common_name && s.common_name.toLowerCase().includes(lowerTerm)) ||
              (s.scientific_name && s.scientific_name.toLowerCase().includes(lowerTerm))
            )
            .map((s: any) => Number(s.id));
          if (matchingSpeciesIds.length > 0) {
            q = q.in('species_id', matchingSpeciesIds.slice(0, 100));
          } else {
            q = q.eq('species_id', -9999);
          }
        }
        return q;
      };

      const normalizeRows = (rawRows: any[]) => {
        const spMap = new Map<number, any>();
        allSpeciesList.forEach((s: any) => spMap.set(Number(s.id), s));
        const sMap = new Map<number, any>();
        sitesList.forEach((s: any) => sMap.set(Number(s.id), s));
        const pMap = new Map<string, any>();
        projectsList.forEach((p: any) => pMap.set(p.id, p));

        return rawRows.map((r: any) => {
          const sp = r.species_id ? spMap.get(Number(r.species_id)) : null;
          const site = r.site_pk ? sMap.get(Number(r.site_pk)) : null;
          const proj = r.project_id ? pMap.get(r.project_id) : null;
          const dObj = r.detected_at ? new Date(r.detected_at) : null;

          return {
            ...r,
            id: r.id,
            project_id: r.project_id,
            project_name: proj?.title || (proj as any)?.name || r.project_name || r.project_id || 'N/A',
            site_name: site?.name || r.site_name || (r.site_pk ? `Site ${r.site_pk}` : 'Unknown Site'),
            recorder_id: r.recorder_id || r.recorder_name || 'N/A',
            common_name: sp?.common_name || r.common_name || (r.species_id ? `Species #${r.species_id}` : 'Unknown'),
            scientific_name: sp?.scientific_name || r.scientific_name || '',
            date: r.date || (dObj ? dObj.toISOString().split('T')[0] : ''),
            time: r.time || (dObj ? dObj.toISOString().split('T')[1].replace('Z', '').split('.')[0] : ''),
            confidence: r.confidence !== undefined ? r.confidence : (r.threshold !== undefined ? r.threshold : 0),
            threshold: r.threshold !== undefined ? r.threshold : (r.confidence !== undefined ? r.confidence : 0)
          };
        });
      };

      // When pageSize is > 1000 (e.g. 2,500, 5,000, 10,000), fetch in parallel 1000-row chunks
      if (pageSize > 1000) {
        const chunkSize = 1000;
        const totalChunks = Math.ceil(pageSize / chunkSize);
        const chunkPromises = [];

        for (let i = 0; i < totalChunks; i++) {
          const chunkStart = baseStart + i * chunkSize;
          const chunkEnd = Math.min(baseStart + (i + 1) * chunkSize - 1, baseEnd);
          
          let q = applyFilters(supabase.from(table).select('*'));
          chunkPromises.push(q.range(chunkStart, chunkEnd));
        }

        const chunkResults = await Promise.all(chunkPromises);
        let aggregatedRows: any[] = [];
        for (const res of chunkResults) {
          if (res.error) {
            console.warn('Chunk error:', res.error);
          } else if (res.data) {
            aggregatedRows.push(...res.data);
          }
        }

        const normalized = normalizeRows(aggregatedRows);
        setPamDetectionsList(normalized);
        setDetectionPage(targetPage);
        setHasMoreDetections(aggregatedRows.length >= pageSize);
      } else {
        // Standard single query for <= 1000 rows
        let query = applyFilters(supabase.from(table).select('*'));
        query = query.range(baseStart, baseEnd);

        const { data, error } = await query;
        
        if (error) {
          console.error('Error loading detections:', error);
          alert('Error loading detections: ' + error.message);
        } else {
          const list = data || [];
          const normalized = normalizeRows(list);
          setPamDetectionsList(normalized);
          setDetectionPage(targetPage);
          setHasMoreDetections(list.length === pageSize);
        }
      }
    } catch (err: any) {
      console.error('Error in handleLoadDetections:', err);
      alert('Failed to load detections: ' + (err.message || 'Unknown network error'));
    } finally {
      setIsDetectionsLoading(false);
    }
  };

  const handleDeletePamDetection = async (id: number) => {
    if (currentRole !== 'Admin') {
      alert('Only administrators can delete detections.');
      return;
    }
    if (confirm('Are you sure you want to delete this detection row?')) {
      const table = detectionsTabScope === 'Lantana' ? 'resto_detections' : 'pam_detections';
      try {
        await apiFetch(`/api/db/detections?table=${table}&id=${id}`, { method: 'DELETE' }, currentUser);
      } catch (err: any) {
        alert('Error deleting detection: ' + err.message);
        return;
      }
      setPamDetectionsList(prev => prev.filter(d => d.id !== id));
      setSelectedDetectionIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showNotification('Detection row deleted successfully.');
    }
  };

  const handleBulkDelete = async () => {
    if (currentRole !== 'Admin') {
      alert('Only administrators can delete detections.');
      return;
    }
    if (selectedDetectionIds.size === 0) return;
    if (confirm(`Move ${selectedDetectionIds.size} selected detection(s) to the Recycle Bin? (Retained safely for 30 days)`)) {
      setIsDetectionsLoading(true);
      const table = detectionsTabScope === 'Lantana' ? 'resto_detections' : 'pam_detections';
      const idsToDelete = Array.from(selectedDetectionIds);
      
      // Delete in chunks of 200 to prevent URL length limits (414 URI Too Long)
      const chunkSize = 200;
      let hasError = false;
      let errorMessage = '';
      
      for (let i = 0; i < idsToDelete.length; i += chunkSize) {
        const chunk = idsToDelete.slice(i, i + chunkSize);
        try {
          await apiFetch(`/api/db/detections?table=${table}`, {
            method: 'DELETE',
            body: JSON.stringify({ ids: chunk })
          }, currentUser);
        } catch (err: any) {
          hasError = true;
          errorMessage = err.message;
          break;
        }
      }
      
      if (hasError) {
        alert('Error deleting rows: ' + errorMessage);
        setIsDetectionsLoading(false);
        return;
      }
      
      setPamDetectionsList(prev => prev.filter(d => !selectedDetectionIds.has(d.id)));
      setSelectedDetectionIds(new Set());
      showNotification(`${idsToDelete.length} detection(s) moved to Recycle Bin (30-day retention).`);
      setIsDetectionsLoading(false);
    }
  };

  const handleOpenDeleteAllModal = (site?: SiteItem) => {
    if (currentRole !== 'Admin') {
      alert('Only administrators can delete detections.');
      return;
    }
    setSiteToDeleteDetections(site || null);
    setDeleteAllConfirmed(false);
    setIsDeleteAllModalOpen(true);
  };

  const handleExecuteDeleteAllDetections = async () => {
    if (currentRole !== 'Admin' && currentRole !== 'Project Manager') {
      alert('Only administrators and project managers can delete detections.');
      return;
    }
    if (!deleteAllConfirmed) return;
    setIsDeletingAll(true);

    const isProjectWide = !siteToDeleteDetections && (pamSelectedSite === 'ALL_SITES' || !pamSelectedSite || pamSelectedSite === 'Select Site');
    
    let siteName = '';
    let projectName = '';
    let projectId = '';

    if (siteToDeleteDetections) {
      siteName = siteToDeleteDetections.name;
      const proj = projectsList.find(p => p.id === siteToDeleteDetections.projectId);
      projectName = proj ? proj.title : siteToDeleteDetections.projectId;
      projectId = siteToDeleteDetections.projectId;
    } else {
      const proj = scopedProjects.find(p => p.id === pamSelectedProject);
      projectName = proj ? proj.title : (pamSelectedProject !== 'Select Project' ? pamSelectedProject : '');
      projectId = pamSelectedProject !== 'Select Project' ? pamSelectedProject : '';
      
      if (!isProjectWide) {
        const siteItem = scopedSites.find(s => s.id === pamSelectedSite || s.name === pamSelectedSite);
        siteName = siteItem ? siteItem.name : pamSelectedSite;
      }
    }

    try {
      let bodyPayload: any = {};
      if (isProjectWide) {
        bodyPayload = {
          deleteAllForProject: {
            projectId,
            projectName
          }
        };
      } else {
        bodyPayload = {
          deleteAllForSite: {
            siteName,
            siteId: siteName,
            projectId,
            projectName,
            table: detectionsTabScope === 'Lantana' ? 'resto_detections' : 'pam_detections'
          }
        };
      }

      const res = await apiFetch('/api/db/detections', {
        method: 'DELETE',
        body: JSON.stringify(bodyPayload)
      }, currentUser);

      setPamDetectionsList([]);
      setSelectedDetectionIds(new Set());
      setIsDeleteAllModalOpen(false);
      const msg = res?.message || (
        isProjectWide 
          ? `All detections for project "${projectName}" were moved to Recycle Bin.`
          : `All detections for site "${siteName}" across all recorders were moved to Recycle Bin.`
      );
      showNotification(msg);
      if (pamSelectedSite !== 'Select Site') {
        handleLoadDetections(0);
      }
    } catch (err: any) {
      alert('Failed to delete detections: ' + (err.message || 'Unknown network error'));
    } finally {
      setIsDeletingAll(false);
    }
  };

  // Form: Register New Site & Recorder
  const [newSiteProjId, setNewSiteProjId] = useState('');
  const [newSiteId, setNewSiteId] = useState('');
  const [newRecorderId, setNewRecorderId] = useState('LC_01');

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    setIsUploadingAudio(true);

    try {
      const filename = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { data, error } = await supabase.storage
        .from('species-audio-bucket')
        .upload(filename, file, { upsert: true });

      if (error) {
        const { data: d2, error: e2 } = await supabase.storage
          .from('audio-clips')
          .upload(filename, file, { upsert: true });

        if (e2) {
          alert('Audio upload error: ' + e2.message);
          return;
        }
        const publicUrl = supabase.storage.from('audio-clips').getPublicUrl(filename).data.publicUrl;
        setNewAudioLink(publicUrl);
      } else {
        const publicUrl = supabase.storage.from('species-audio-bucket').getPublicUrl(filename).data.publicUrl;
        setNewAudioLink(publicUrl);
      }
      showNotification('Avian call audio clip uploaded to species-audio-bucket!');
    } catch (err: any) {
      alert('Upload error: ' + err.message);
    } finally {
      setIsUploadingAudio(false);
    }
  };

  useEffect(() => {
    async function loadData() {
      try {
        const [{ data: projs }, { data: sitesData }, { data: lantanaSites }, { data: speciesEco }, { data: allSpeciesData }] = await Promise.all([
          supabase.from('projects').select('*').order('created_at', { ascending: false }),
          supabase.from('sites').select('*').order('created_at', { ascending: false }),
          supabase.from('lantana_sites').select('*').order('site_name'),
          supabase.from('lantana_species_ecology').select('*').order('scientific_name'),
          supabase.from('species').select('*').order('common_name')
        ]);

        if (allSpeciesData) {
          setAllSpeciesList(allSpeciesData);
        }

        const assignedProjSet = new Set(
          (currentUser?.assignedProjects || []).map((x: string) => String(x).toLowerCase().trim()).filter(Boolean)
        );
        const assignedSiteSet = new Set(
          (currentUser?.assignedSites || []).map((x: string) => String(x).toLowerCase().trim()).filter(Boolean)
        );

        const matchesAssignedSite = (s: any) => {
          const candidates = [s.id, s.unique_site_id, s.site_id, s.name, s.site_name]
            .map(v => String(v || '').toLowerCase().trim())
            .filter(Boolean);
          return candidates.some(c => assignedSiteSet.has(c));
        };

        const siteProjIds = new Set<string>();
        if (currentRole === 'Site Manager') {
          (sitesData || []).forEach((s: any) => { if (matchesAssignedSite(s) && s.project_id) siteProjIds.add(String(s.project_id).toLowerCase().trim()); });
          (lantanaSites || []).forEach((s: any) => { if (matchesAssignedSite(s) && s.project_id) siteProjIds.add(String(s.project_id).toLowerCase().trim()); });
        }

        const matchesAssignedProject = (p: any) => {
          const pid = String(p.id || '').toLowerCase().trim();
          const pname = String(p.name || p.title || '').toLowerCase().trim();
          return assignedProjSet.has(pid) || assignedProjSet.has(pname);
        };

        if (projs) {
          let allowedProjs = projs;
          if (currentRole === 'Project Manager') {
            allowedProjs = allowedProjs.filter(matchesAssignedProject);
          } else if (currentRole === 'Site Manager') {
            allowedProjs = allowedProjs.filter((p: any) => {
              if (assignedProjSet.size > 0 && matchesAssignedProject(p)) return true;
              return siteProjIds.has(String(p.id || '').toLowerCase().trim());
            });
          }
          setProjectsList(allowedProjs.map(mapDbProjectToItem));
        }

        const allowedProjIdSet = new Set(
          (projs || [])
            .filter((p: any) => {
              if (currentRole === 'Admin') return true;
              if (currentRole === 'Project Manager') return matchesAssignedProject(p);
              if (currentRole === 'Site Manager') return (assignedProjSet.size > 0 && matchesAssignedProject(p)) || siteProjIds.has(String(p.id || '').toLowerCase().trim());
              return false;
            })
            .map((p: any) => String(p.id || '').toLowerCase().trim())
        );

        if (sitesData) {
          let allowedSites = sitesData;
          if (currentRole === 'Project Manager') {
            allowedSites = allowedSites.filter((s: any) => allowedProjIdSet.has(String(s.project_id || '').toLowerCase().trim()));
          } else if (currentRole === 'Site Manager') {
            allowedSites = allowedSites.filter(matchesAssignedSite);
          }
          setSitesList(allowedSites.map(mapDbSiteToItem));
        }
        if (lantanaSites) {
          let allowedLantanaSites = lantanaSites;
          if (currentRole === 'Project Manager') {
            allowedLantanaSites = allowedLantanaSites.filter((s: any) => allowedProjIdSet.has(String(s.project_id || '').toLowerCase().trim()));
          } else if (currentRole === 'Site Manager') {
            allowedLantanaSites = allowedLantanaSites.filter(matchesAssignedSite);
          }
          setlantanaSitesList(allowedLantanaSites);
        }
        if (speciesEco) setSpeciesEcologyList(speciesEco);

        // Find detected taxa not yet curated in lantana_species_ecology
        if (allSpeciesData && speciesEco) {
          const mappedSet = new Set(speciesEco.map((s: any) => s.common_name.toLowerCase()));
          const unmapped = Array.from(new Set(
            allSpeciesData
              .map((d: any) => d.common_name)
              .filter((name: string) => name && !mappedSet.has(name.toLowerCase()))
          ));
          setUnmappedSpecies(unmapped);
        }

        // Load Shapefiles Manifest
        try {
          const sfRes = await fetch('/api/db/shapefiles');
          const sfData = await sfRes.json();
          if (sfData && Array.isArray(sfData.items)) {
            setShapefilesList(sfData.items);
          }
        } catch (sfErr) {
          console.error('Failed to load initial shapefiles:', sfErr);
        }
      } catch (e) {
        console.error('Failed to fetch PAM admin data from Supabase:', e);
      }
    }
    loadData();
  }, [currentRole, currentUser]);

  const loadShapefiles = async () => {
    setIsShapefilesLoading(true);
    try {
      const res = await fetch('/api/db/shapefiles');
      const data = await res.json();
      setShapefilesList(data.items || []);
    } catch (err) {
      console.error('Failed to load shapefiles:', err);
    } finally {
      setIsShapefilesLoading(false);
    }
  };

  const getShapefileProject = (item: any): ProjectItem | undefined => {
    if (item.projectId) {
      const p = projectsList.find(proj => proj.id.toLowerCase() === item.projectId.toLowerCase());
      if (p) return p;
    }
    const tId = (item.targetId || item.id || '').toLowerCase();
    const directMatch = projectsList.find(proj => proj.id.toLowerCase() === tId);
    if (directMatch) return directMatch;
    
    const prefix = tId.split(/[-_]/)[0];
    const prefixMatch = projectsList.find(proj => proj.id.toLowerCase() === prefix);
    if (prefixMatch) return prefixMatch;

    const siteId = (item.siteId || item.targetId || '').toLowerCase();
    const site = sitesList.find(s => String(s.id || '').toLowerCase() === siteId || String(s.name || '').toLowerCase() === siteId) || lantanaSitesList.find(s => String(s.id || '').toLowerCase() === siteId || String(s.site_name || '').toLowerCase() === siteId);
    if (site) {
      const projId = site.projectId || site.project_id;
      const p = projectsList.find(proj => proj.id.toLowerCase() === (projId || '').toLowerCase());
      if (p) return p;
    }

    return projectsList.find(proj => tId.includes(proj.id.toLowerCase()));
  };

  const filteredShapefiles = useMemo(() => {
    return shapefilesList.filter(item => {
      if (currentRole !== 'Admin') {
        const proj = getShapefileProject(item);
        if (!proj || !permittedProjectIds.has(proj.id)) {
          return false;
        }
      }
      // 1. Filter by Scope
      if (shapefileFilterScope !== 'ALL' && item.targetType !== shapefileFilterScope) {
        return false;
      }
      // 2. Filter by Project
      if (shapefileFilterProject !== 'ALL') {
        const proj = getShapefileProject(item);
        if (!proj || proj.id.toLowerCase() !== shapefileFilterProject.toLowerCase()) {
          return false;
        }
      }
      // 3. Filter by search query
      if (shapefileSearchQuery.trim()) {
        const query = shapefileSearchQuery.toLowerCase().trim();
        const name = (item.name || '').toLowerCase();
        const id = (item.targetId || item.id || '').toLowerCase();
        const proj = getShapefileProject(item);
        const projTitle = (proj?.title || '').toLowerCase();
        const projId = (proj?.id || '').toLowerCase();
        if (!name.includes(query) && !id.includes(query) && !projTitle.includes(query) && !projId.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }, [shapefilesList, shapefileFilterProject, shapefileFilterScope, shapefileSearchQuery, projectsList, sitesList, lantanaSitesList]);

  const projectShapefileCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    shapefilesList.forEach(item => {
      const proj = getShapefileProject(item);
      const projId = proj ? proj.id : 'unassigned';
      counts[projId] = (counts[projId] || 0) + 1;
    });
    return counts;
  }, [shapefilesList, projectsList, sitesList, lantanaSitesList]);

  const handleDeleteShapefile = (item: any) => {
    if (currentRole !== 'Admin') {
      alert('Only administrators can delete shapefiles.');
      return;
    }
    setShapefileToDelete(item);
  };

  const executeDeleteShapefile = async () => {
    if (!shapefileToDelete) return;
    if (currentRole !== 'Admin') {
      alert('Only administrators can delete shapefiles.');
      return;
    }
    const item = shapefileToDelete;
    const label = item.name || item.targetId || item.id;
    setIsDeletingShapefile(true);
    setDeletingShapefileId(item.targetId || item.id);
    try {
      await apiFetch(`/api/db/shapefiles?id=${encodeURIComponent(item.targetId || item.id)}`, {
        method: 'DELETE'
      }, currentUser);

      setShapefilesList(prev => prev.filter(s => (s.targetId || s.id) !== (item.targetId || item.id)));
      showNotification(`Shapefile "${label}" deleted successfully.`);
      if (inspectingShapefile && (inspectingShapefile.targetId || inspectingShapefile.id) === (item.targetId || item.id)) {
        setInspectingShapefile(null);
        setInspectGeoJson(null);
      }
      setShapefileToDelete(null);
    } catch (err: any) {
      alert('Error deleting shapefile: ' + (err.message || 'Unknown network error'));
    } finally {
      setIsDeletingShapefile(false);
      setDeletingShapefileId(null);
    }
  };

  const handleInspectShapefile = async (item: any) => {
    setInspectingShapefile(item);
    setIsInspectLoading(true);
    setInspectGeoJson(null);
    try {
      const res = await fetch(`/api/db/shapefiles?id=${encodeURIComponent(item.targetId || item.id)}`);
      const data = await res.json();
      if (data.geojson) {
        setInspectGeoJson(data.geojson);
      }
    } catch (err) {
      console.error('Error fetching shapefile geojson:', err);
    } finally {
      setIsInspectLoading(false);
    }
  };

  const handleDownloadGeoJson = (item: any, geojsonObj?: any) => {
    const geo = geojsonObj || inspectGeoJson;
    if (!geo) return;
    const blob = new Blob([JSON.stringify(geo, null, 2)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${item.targetId || item.id || 'shapefile'}.geojson`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSaveNewShapefile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadShapefileResult) {
      alert('Please select and upload a valid shapefile or GeoJSON file (.zip, .geojson, .kmz, .kml).');
      return;
    }
    if (!uploadShapefileProjId) {
      alert('Please select a target project.');
      return;
    }
    const targetId = uploadShapefileType === 'project' 
      ? uploadShapefileProjId 
      : (uploadShapefileSiteId || `${uploadShapefileProjId}_site`);
    
    setIsSavingShapefile(true);
    try {
      await apiFetch('/api/db/shapefiles', {
        method: 'POST',
        body: JSON.stringify({
          targetId,
          targetType: uploadShapefileType,
          name: uploadShapefileName || targetId,
          habitat: uploadShapefileHabitat,
          projectId: uploadShapefileProjId,
          siteId: uploadShapefileType === 'site' ? uploadShapefileSiteId : undefined,
          geojson: uploadShapefileResult.geojson,
          centroid: uploadShapefileResult.centroid
        })
      }, currentUser);

      showNotification(`Shapefile for "${uploadShapefileName || targetId}" saved successfully!`);
      setUploadShapefileResult(null);
      setUploadShapefileName('');
      setIsUploadShapefileOpen(false);
      await loadShapefiles();
    } catch (err: any) {
      alert('Error saving shapefile: ' + (err.message || 'Unknown network error'));
    } finally {
      setIsSavingShapefile(false);
    }
  };

  // Form: Create New Project
  const [newProjId, setNewProjId] = useState('');
  const [newProjTitle, setNewProjTitle] = useState('');
  const [newProjCategory, setNewProjCategory] = useState<'PAM' | 'Lantana' | 'Live'>('PAM'); // Type of Dashboard
  const [newProjDomain, setNewProjDomain] = useState<string>('restoration'); // Type of Project
  const [customProjDomain, setCustomProjDomain] = useState<string>(''); // Custom Type of Project
  const [newProjDefaultConf, setNewProjDefaultConf] = useState<number>(0.7);
  const [newProjTag, setNewProjTag] = useState('');
  const [newProjCollab, setNewProjCollab] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [newProjImage, setNewProjImage] = useState('');
  const [newProjPublic, setNewProjPublic] = useState<boolean>(true);
  const [newProjShapefile, setNewProjShapefile] = useState<ParsedShapefileResult | null>(null);

  // Edit Project Modal States
  const [editingProj, setEditingProj] = useState<ProjectItem | null>(null);
  const [editProjTitle, setEditProjTitle] = useState('');
  const [editProjDesc, setEditProjDesc] = useState('');
  const [editProjCollab, setEditProjCollab] = useState('');
  const [editProjImage, setEditProjImage] = useState('');
  const [editProjType, setEditProjType] = useState('PAM'); // Type of Dashboard
  const [editProjCategory, setEditProjCategory] = useState('restoration'); // Type of Project
  const [editCustomProjCategory, setEditCustomProjCategory] = useState(''); // Custom Type of Project
  const [editProjPublic, setEditProjPublic] = useState<boolean>(true);
  const [editProjShapefile, setEditProjShapefile] = useState<ParsedShapefileResult | null>(null);
  const [visibilityTargetProjId, setVisibilityTargetProjId] = useState<string>('');
  const [isUpdatingVisibility, setIsUpdatingVisibility] = useState<boolean>(false);

  // Edit Site Modal States
  const [editingSite, setEditingSite] = useState<SiteItem | null>(null);
  const [editSiteName, setEditSiteName] = useState('');
  const [editSiteElev, setEditSiteElev] = useState('');
  const [editSiteLat, setEditSiteLat] = useState<number | ''>(13.58);
  const [editSiteLng, setEditSiteLng] = useState<number | ''>(75.64);
  const [editSiteProjId, setEditSiteProjId] = useState('');
  const [editRecorderId, setEditRecorderId] = useState('');
  const [newSiteShapefile, setNewSiteShapefile] = useState<ParsedShapefileResult | null>(null);
  const [editSiteShapefile, setEditSiteShapefile] = useState<ParsedShapefileResult | null>(null);

  // Synchronize Tab 2 (Projects & Sites) project selection independently
  useEffect(() => {
    if (projectsList.length === 0) return;

    const currentTypeTarget = selectedProjectType === 'Lantana' ? 'Lantana' : 'PAM';
    const otherTypeTarget = selectedProjectType === 'Lantana' ? 'PAM' : 'Lantana';
    const matchingCurrent = projectsList.filter(p => p.type === currentTypeTarget && permittedProjectIds.has(p.id));

    if (matchingCurrent.length === 0) {
      const matchingOther = projectsList.filter(p => p.type === otherTypeTarget && permittedProjectIds.has(p.id));
      if (matchingOther.length > 0) {
        setSelectedProjectType(selectedProjectType === 'Lantana' ? 'Common' : 'Lantana');
        return;
      }
      setSelectedProjectId('');
      setNewSiteProjId('');
      return;
    }

    const stillValid = matchingCurrent.some(p => p.id === selectedProjectId);
    if (!stillValid) {
      const nextId = matchingCurrent[0].id;
      setSelectedProjectId(nextId);
      setNewSiteProjId(nextId);
    }
  }, [selectedProjectType, projectsList, permittedProjectIds]);

  // Synchronize Tab 1 (Batch Upload) dataset type & target project independently
  useEffect(() => {
    if (projectsList.length === 0) return;

    const currentTypeTarget = selectedUploadProjectType === 'Lantana' ? 'Lantana' : 'PAM';
    const otherTypeTarget = selectedUploadProjectType === 'Lantana' ? 'PAM' : 'Lantana';
    const uploadProjects = projectsList.filter(p => p.type === currentTypeTarget && permittedProjectIds.has(p.id));

    if (uploadProjects.length === 0) {
      const otherProjects = projectsList.filter(p => p.type === otherTypeTarget && permittedProjectIds.has(p.id));
      if (otherProjects.length > 0) {
        setSelectedUploadProjectType(selectedUploadProjectType === 'Lantana' ? 'Common' : 'Lantana');
        return;
      }
      setSelectedUploadProjId('');
      return;
    }

    const stillValid = uploadProjects.some(p => p.id === selectedUploadProjId);
    if (!stillValid) {
      setSelectedUploadProjId(uploadProjects[0].id);
    }
  }, [selectedUploadProjectType, projectsList, permittedProjectIds]);

  // Synchronize Tab 4 (Detections Management) scope when manager only has one project type
  useEffect(() => {
    if (projectsList.length === 0) return;
    const currentTypeTarget = detectionsTabScope === 'Lantana' ? 'Lantana' : 'PAM';
    const otherTypeTarget = detectionsTabScope === 'Lantana' ? 'PAM' : 'Lantana';
    const hasCurrent = projectsList.some(p => p.type === currentTypeTarget && permittedProjectIds.has(p.id));
    if (!hasCurrent) {
      const hasOther = projectsList.some(p => p.type === otherTypeTarget && permittedProjectIds.has(p.id));
      if (hasOther) {
        setDetectionsTabScope(detectionsTabScope === 'Lantana' ? 'Common' : 'Lantana');
      }
    }
  }, [detectionsTabScope, projectsList, permittedProjectIds]);

  // Synchronize selectedUploadSiteId to first site belonging to selected upload project
  useEffect(() => {
    if (!selectedUploadProjId) {
      setSelectedUploadSiteId('');
      return;
    }
    const uploadSites = getUploadSites();
    if (uploadSites.length > 0) {
      const stillValid = uploadSites.some(s => s.id === selectedUploadSiteId || s.name === selectedUploadSiteId);
      if (!stillValid) {
        setSelectedUploadSiteId(uploadSites[0].id);
      }
    } else {
      setSelectedUploadSiteId('');
    }
  }, [selectedUploadProjId, selectedUploadProjectType, sitesList, lantanaSitesList, permittedSiteIds]);

  // Synchronize selectedUploadRecorderId when site, project, or type changes
  useEffect(() => {
    setIsCustomUploadRecorder(false);
    const recorders = getUploadRecorders();
    if (recorders.length > 0) {
      const stillValid = recorders.some(r => r === selectedUploadRecorderId);
      if (!stillValid) {
        setSelectedUploadRecorderId(recorders[0]);
      }
    } else {
      setSelectedUploadRecorderId('');
    }
  }, [selectedUploadSiteId, selectedUploadProjId, selectedUploadProjectType, sitesList, lantanaSitesList, permittedSiteIds]);

  useEffect(() => {
    loadNotifications();
    if (currentRole === 'Admin') loadRecycleBin();
  }, [currentRole]);

  useEffect(() => {
    if (activeTab === 'notifications') loadNotifications();
    if (activeTab === 'recycle_bin') loadRecycleBin();
  }, [activeTab]);

  // Helper function to get filtered sites based on project type and selected project
  const getFilteredSites = () => {
    if (selectedProjectType === 'Lantana') {
      // For Lantana, use lantana_sites table, scoped to selected project
      return lantanaSitesList
        .filter((lantanaSite: any) => {
          if (!permittedSiteIds.has(lantanaSite.id)) return false;
          if (!selectedProjectId) return true;
          if (lantanaSite.project_id) return lantanaSite.project_id === selectedProjectId;
          return String(lantanaSite.id || '').startsWith(`${selectedProjectId}_`);
        })
        .map((lantanaSite: any) => {
          const idParts = String(lantanaSite.id || '').split('_');
          const derivedRecorderId = idParts.length >= 3 ? idParts.slice(2).join('_') : (lantanaSite.recorder_id || lantanaSite.id);
          return {
            id: lantanaSite.id,
            projectId: lantanaSite.project_id || idParts[0] || '',
            name: lantanaSite.site_name || idParts[1] || lantanaSite.id,
            elevation: lantanaSite.elevation || '',
            status: 'Active',
            latitude: lantanaSite.lat != null ? Number(lantanaSite.lat) : undefined,
            longitude: lantanaSite.long != null ? Number(lantanaSite.long) : undefined,
            expectedFiles: lantanaSite.number_of_files || 0,
            recorderId: lantanaSite.recorder_id || derivedRecorderId,
            source: 'Lantana' as const
          };
        });
    } else {
      // For Common, use sites table filtered by selected project
      return sitesList.filter(s => s.projectId === selectedProjectId && permittedSiteIds.has(s.id));
    }
  };

  // Helper function to get filtered projects based on project type
  const getFilteredProjects = () => {
    const base = selectedProjectType === 'Lantana'
      ? projectsList.filter(p => p.type === 'Lantana')
      : projectsList.filter(p => p.type === 'PAM');
    return base.filter(p => permittedProjectIds.has(p.id));
  };

  // Helper functions for the batch upload tab dropdown cascade
  const getUploadProjects = () => {
    const base = selectedUploadProjectType === 'Lantana'
      ? projectsList.filter(p => p.type === 'Lantana')
      : projectsList.filter(p => p.type === 'PAM');
    return base.filter(p => permittedProjectIds.has(p.id));
  };

  const getUploadSites = () => {
    if (selectedUploadProjectType === 'Lantana') {
      const filtered = lantanaSitesList
        .filter((lantanaSite: any) => {
          if (!permittedSiteIds.has(lantanaSite.id)) return false;
          if (!selectedUploadProjId) return true;
          if (lantanaSite.project_id) return lantanaSite.project_id === selectedUploadProjId;
          return String(lantanaSite.id || '').startsWith(`${selectedUploadProjId}_`);
        });

      const uniqueSites: any[] = [];
      const seen = new Set<string>();
      for (const s of filtered) {
        const idParts = String(s.id || '').split('_');
        const siteName = s.site_name || idParts[1] || s.id;
        const norm = siteName.toLowerCase();
        if (!seen.has(norm)) {
          seen.add(norm);
          const derivedRecorderId = idParts.length >= 3 ? idParts.slice(2).join('_') : (s.recorder_id || s.id);
          const recCount = filtered.filter((f: any) => {
            const fParts = String(f.id || '').split('_');
            const fName = (f.site_name || fParts[1] || f.id).toLowerCase();
            return fName === norm;
          }).length;
          uniqueSites.push({
            id: s.id,
            projectId: s.project_id || idParts[0] || '',
            name: siteName,
            elevation: s.elevation || '',
            status: 'Active',
            latitude: s.lat != null ? Number(s.lat) : undefined,
            longitude: s.long != null ? Number(s.long) : undefined,
            expectedFiles: s.number_of_files || 0,
            recorderId: s.recorder_id || derivedRecorderId,
            recorderCount: recCount,
            source: 'Lantana' as const
          });
        }
      }
      return uniqueSites.sort((a, b) => a.name.localeCompare(b.name));
    }

    // Common PAM sites: deduplicated by name with recorder count
    const filtered = sitesList.filter(s => s.projectId === selectedUploadProjId && permittedSiteIds.has(s.id));
    const uniqueSites: any[] = [];
    const seen = new Set<string>();
    for (const s of filtered) {
      const siteName = s.name || s.id;
      const norm = siteName.toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        const recCount = filtered.filter(f => (f.name || f.id).toLowerCase() === norm).length;
        uniqueSites.push({
          id: s.id,
          projectId: s.projectId,
          name: siteName,
          elevation: s.elevation || '',
          status: s.status || 'Active',
          latitude: s.latitude,
          longitude: s.longitude,
          recorderId: s.recorderId,
          recorderCount: recCount,
          source: s.source
        });
      }
    }
    return uniqueSites.sort((a, b) => a.name.localeCompare(b.name));
  };

  const getUploadRecorders = () => {
    const selectedSite = getUploadSites().find(s => s.id === selectedUploadSiteId || s.name === selectedUploadSiteId);
    if (!selectedSite) return [];

    const normSiteName = (selectedSite.name || '').toLowerCase();
    const allRecorders = new Set<string>();

    if (selectedUploadProjectType === 'Lantana') {
      const matching = lantanaSitesList.filter(s => {
        const idParts = String(s.id || '').split('_');
        const sName = (s.site_name || idParts[1] || s.id).toLowerCase();
        const pId = s.project_id || idParts[0];
        return sName === normSiteName && (!selectedUploadProjId || pId === selectedUploadProjId);
      });
      matching.forEach(s => {
        const idParts = String(s.id || '').split('_');
        const derived = idParts.length >= 3 ? idParts.slice(2).join('_') : (s.recorder_id || s.id);
        const rId = s.recorder_id || derived;
        if (rId) allRecorders.add(String(rId).toUpperCase());
      });
    } else {
      // Common PAM:
      // 1. All matching entries in sitesList for this project and site name
      const matching = sitesList.filter(s => 
        s.projectId === selectedUploadProjId && 
        permittedSiteIds.has(s.id) &&
        (s.name || '').toLowerCase() === normSiteName
      );
      matching.forEach(s => {
        if (s.recorderId) allRecorders.add(String(s.recorderId).toUpperCase());
      });

      // 2. Direct recorderId on the selectedSite
      if (selectedSite.recorderId) {
        allRecorders.add(String(selectedSite.recorderId).toUpperCase());
      }

      // 3. Fallback default if none registered
      if (allRecorders.size === 0) {
        allRecorders.add('REC_01');
      }
    }

    return Array.from(allRecorders).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
  };
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteElev, setNewSiteElev] = useState('');
  const [newSiteLat, setNewSiteLat] = useState<number | ''>('');
  const [newSiteLng, setNewSiteLng] = useState<number | ''>('');
  const [newSiteFiles, setNewSiteFiles] = useState<number | ''>('');

  const showNotification = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4500);
  };

  // Helper: Normalize Site Code (e.g. LNT-LC03 -> lc_03)
  const normalizeSiteCode = (name: string): string => {
    return name.trim().toLowerCase().replace(/[-\s]+/g, '_');
  };

  // Handler: Parse CSV Filename for Site Code
  const handleCsvFilePicker = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      // Filter out BirdNET analysis parameters, config files, and non-detection CSVs
      const filesArr = Array.from(e.target.files).filter(f => {
        const lower = f.name.toLowerCase();
        if (lower.includes('analysis_params') || lower.includes('analysis_parameters') || lower.includes('config') || lower.includes('metadata')) {
          return false;
        }
        return true;
      });

      if (filesArr.length === 0) {
        alert('No valid detection CSV files found in the selection. Analysis parameter files (e.g. BirdNET_analysis_params.csv) are automatically skipped.');
        setUploadFiles([]);
        return;
      }

      setUploadFiles(filesArr);

      const filename = filesArr[0].name;
      let code = '';
      const lantanaMatch = filename.match(/LNT-([A-Za-z0-9]+)/);
      if (lantanaMatch) {
        code = normalizeSiteCode(lantanaMatch[1]);
      } else {
        const parts = filename.split('_');
        code = parts.length > 1 ? normalizeSiteCode(parts[0]) : 'site_01';
      }

      setParsedSiteCode(code.toUpperCase());
      // Don't auto-set site name from filename — use the dropdown-selected site name instead

      const exists = sitesList.some(s => String(s.id || '').toLowerCase() === code.toLowerCase() || String(s.name || '').toLowerCase() === code.toLowerCase());
      if (exists) {
        setCsvSiteAction('existing');
      } else {
        setCsvSiteAction('create');
      }
    }
  };

  const handleBatchUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadFiles.length === 0) return;

    // Resolve selected site and project from the upload cascade
    if (!selectedUploadProjId || !permittedProjectIds.has(selectedUploadProjId)) {
      alert('Please select a valid assigned Target Project before uploading.');
      return;
    }
    const uploadSite = getUploadSites().find(s => s.id === selectedUploadSiteId || s.name === selectedUploadSiteId);
    if (!uploadSite && !csvNewSiteName.trim()) {
      alert('Please register or select a valid Target Site Node for this project.');
      return;
    }
    const effectiveSiteName = uploadSite?.name || csvNewSiteName || selectedUploadSiteId;
    const effectiveRecorderId = isCustomUploadRecorder && customUploadRecorderId.trim()
      ? customUploadRecorderId.trim().toUpperCase()
      : (selectedUploadRecorderId || uploadSite?.recorderId || 'REC_01');
    const uploadProj = projectsList.find(p => p.id === selectedUploadProjId);
    const effectiveProjectName = uploadProj?.title || (uploadProj as any)?.name || selectedUploadProjId || 'unknown';
    const targetTable = selectedUploadProjectType === 'Lantana' ? 'resto_detections' : 'pam_detections';

    setIsUploading(true);
    setUploadProgress(1);
    setUploadingFileName(`Preparing ${uploadFiles.length} file(s)...`);
    // Yield one frame so the progress modal paints immediately before parsing large CSVs
    await new Promise(resolve => setTimeout(resolve, 0));

    const splitDelimitedLine = (rawLine: string, delim: string): string[] => {
      if (delim !== ',') return rawLine.split(delim);
      const out: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let c = 0; c < rawLine.length; c++) {
        const ch = rawLine[c];
        if (ch === '"') {
          if (inQuotes && rawLine[c + 1] === '"') {
            cur += '"';
            c++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          out.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
      out.push(cur);
      return out;
    };

    try {
      // Parse uploaded Raven Selection Tables (.txt) or BirdNET CSVs (.csv) and save detections
      let totalInserted = 0;
      let batchMinDate = '';
      let batchMaxDate = '';
      for (let idx = 0; idx < uploadFiles.length; idx++) {
        const file = uploadFiles[idx];
        const fileBasePct = (idx / uploadFiles.length) * 100;
        const fileSpanPct = 100 / uploadFiles.length;
        setUploadingFileName(`Reading ${file.name}...`);
        setUploadProgress(Math.max(1, Math.round(fileBasePct)));
        try {
          const text = await file.text();
          const lines = text.split(/\r?\n/);
          if (lines.length < 2) {
            alert(`File ${file.name} is empty or has only one line.`);
            continue;
          }

          // Detect delimiter accurately: tab (.txt Raven Selection Table) or comma (.csv)
          const firstLine = lines[0];
          const hasTabs = firstLine.includes('\t');
          const delimiter = hasTabs ? '\t' : (firstLine.includes(',') ? ',' : '\t');
          const findHeader = (headers: string[], ...names: string[]) => {
            const lowerNames = names.map(n => n.toLowerCase());
            return headers.findIndex(h => {
              const clean = h.trim().toLowerCase().replace(/[\r\n"']/g, '');
              return lowerNames.includes(clean);
            });
          };

          const rawHeader = splitDelimitedLine(firstLine, delimiter);
          const header = rawHeader.map(h => h.trim().replace(/^["']|["']$/g, ''));
          const commonNameIdx = findHeader(header, 'Common Name', 'Common name', 'Species', 'Species Name', 'Bird');
          const confidenceIdx = findHeader(header, 'Confidence', 'Score', 'Probability', 'Threshold');
          const sciNameIdx = findHeader(header, 'Scientific name', 'Scientific Name', 'Sci Name');
          const startIdx = findHeader(header, 'Start (s)', 'Begin Time (s)', 'Begin Time', 'Start Time (s)', 'Start Time', 'Start');
          const endIdx = findHeader(header, 'End (s)', 'End Time (s)', 'End Time', 'End');
          const fileIdx = findHeader(header, 'File', 'Begin Path', 'File Offset (s)', 'Audio Path');

          if (commonNameIdx === -1 || confidenceIdx === -1) {
            const lowerName = file.name.toLowerCase();
            if (lowerName.includes('param') || lowerName.includes('config') || lowerName.includes('setting') || lowerName.includes('metadata')) {
              console.warn(`Skipping non-detection file: ${file.name}`);
              continue;
            }
            alert(`File ${file.name} is missing 'Common Name' or 'Confidence' column. Columns found: ${header.join(', ')}`);
            continue;
          }

          const detectionsToInsert: any[] = [];
          const baseMsCache = new Map<string, number | null>();
          let fileMinDate = '';
          let fileMaxDate = '';
          const fallbackNow = new Date();
          const fallbackIso = fallbackNow.toISOString();
          const fallbackDateStr = fallbackIso.split('T')[0];
          const fallbackTimeStr = fallbackIso.split('T')[1].split('.')[0];

          for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            const cols = splitDelimitedLine(line, delimiter);
            if (cols.length <= Math.max(commonNameIdx, confidenceIdx)) continue;

            const commonName = cols[commonNameIdx]?.trim().replace(/^["']|["']$/g, '');
            const confidenceVal = parseFloat(cols[confidenceIdx]);
            if (!commonName || isNaN(confidenceVal)) continue;

            const scientificName = (sciNameIdx !== -1 && cols[sciNameIdx]?.trim())
              ? cols[sciNameIdx].trim().replace(/^["']|["']$/g, '')
              : commonName;
            const startSeconds = (startIdx !== -1 && cols[startIdx]?.trim())
              ? parseFloat(cols[startIdx])
              : 0.0;
            const endSeconds = (endIdx !== -1 && cols[endIdx]?.trim())
              ? parseFloat(cols[endIdx])
              : (startSeconds + 3.0);
            const fileValue = (fileIdx !== -1 && cols[fileIdx]?.trim())
              ? cols[fileIdx].trim().replace(/^["']|["']$/g, '')
              : '';

            const sourceFilename = fileValue.split(/[\\/]/).pop() || file.name;

            let baseMs = baseMsCache.get(sourceFilename);
            if (baseMs === undefined) {
              const dateMatch = sourceFilename.match(/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
              if (dateMatch) {
                const [, y, m, d, hh, mm, ss] = dateMatch;
                const parsed = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}+05:30`).getTime();
                baseMs = isNaN(parsed) ? null : parsed;
              } else {
                baseMs = null;
              }
              baseMsCache.set(sourceFilename, baseMs);
            }

            let localDateStr = fallbackDateStr;
            let localTimeStr = fallbackTimeStr;
            let utcIsoTimestamp = fallbackIso;
            if (baseMs !== null) {
              const rowUtc = new Date(baseMs + startSeconds * 1000);
              utcIsoTimestamp = rowUtc.toISOString();
              const istDate = new Date(rowUtc.getTime() + 5.5 * 3600 * 1000);
              const istIso = istDate.toISOString();
              localDateStr = istIso.split('T')[0];
              localTimeStr = istIso.split('T')[1].split('.')[0];
            }

            if (!fileMinDate || localDateStr < fileMinDate) fileMinDate = localDateStr;
            if (!fileMaxDate || localDateStr > fileMaxDate) fileMaxDate = localDateStr;
            if (!batchMinDate || localDateStr < batchMinDate) batchMinDate = localDateStr;
            if (!batchMaxDate || localDateStr > batchMaxDate) batchMaxDate = localDateStr;

            detectionsToInsert.push({
              project_id: selectedUploadProjId,
              project_name: effectiveProjectName,
              unique_site_id: effectiveSiteName,
              site_name: effectiveSiteName,
              recorder_id: effectiveRecorderId,
              recorder_name: effectiveRecorderId,
              date: localDateStr,
              time: localTimeStr,
              timestamp: utcIsoTimestamp,
              start_time: startSeconds,
              end_time: endSeconds,
              common_name: commonName,
              scientific_name: scientificName,
              threshold: confidenceVal,
              confidence: confidenceVal,
              file_name: sourceFilename
            });
          }

          if (detectionsToInsert.length > 0) {
            // Send larger batches (1500 rows) and defer hourly rollup refresh until the final chunk
            const chunkSize = 1500;
            const totalRows = detectionsToInsert.length;
            let fileAborted = false;

            for (let offset = 0; offset < totalRows; offset += chunkSize) {
              const chunk = detectionsToInsert.slice(offset, offset + chunkSize);
              const doneAfterChunk = Math.min(offset + chunk.length, totalRows);

              setUploadingFileName(
                `Ingesting ${file.name} (${offset.toLocaleString()} / ${totalRows.toLocaleString()} rows)...`
              );

              try {
                await apiFetch('/api/db/detections', {
                  method: 'POST',
                  body: JSON.stringify({
                    project_id: selectedUploadProjId,
                    table: targetTable,
                    records: chunk,
                    skip_rollup: true
                  })
                }, currentUser);
                totalInserted += chunk.length;

                const chunkRatio = doneAfterChunk / totalRows;
                setUploadProgress(Math.min(96, Math.max(1, Math.round(fileBasePct + chunkRatio * fileSpanPct * 0.95))));
              } catch (err: any) {
                alert(`Error inserting detections for ${file.name} (after ${totalInserted.toLocaleString()} rows): ` + err.message);
                fileAborted = true;
                break;
              }
            }
            if (fileAborted) break;
          }
        } catch (err: any) {
          alert(`Error reading file ${file.name}: ` + err.message);
        }
      }

      if (totalInserted > 0) {
        setUploadingFileName('Syncing hourly analytics & dashboard rollups...');
        setUploadProgress(98);
        try {
          await apiFetch('/api/db/detections', {
            method: 'POST',
            body: JSON.stringify({
              action: 'refresh_rollup',
              project_id: selectedUploadProjId,
              rollup_from: batchMinDate || undefined,
              rollup_to: batchMaxDate || undefined
            })
          }, currentUser);
          setUploadProgress(100);
        } catch (rollupErr: any) {
          console.warn('Final rollup sync warning:', rollupErr);
        }
      }

      alert(`Processed ${uploadFiles.length} file(s). Successfully saved ${totalInserted} detections to the database!`);
      setUploadFiles([]);
      setParsedSiteCode('');
    } catch (globalErr: any) {
      alert('Global upload error: ' + globalErr.message);
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      setUploadingFileName('');
    }
  };

  // Handler: Create Project
  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentRole !== 'Admin') {
      alert('Only admins can create new projects.');
      return;
    }
    if (!newProjId || !newProjTitle) return;

    const projectId = normalizeProjectId(newProjId);
    if (!projectId) {
      alert('Please enter a valid Project ID using letters or numbers.');
      return;
    }
    const effectiveCategory = (newProjDomain === 'custom' ? customProjDomain.trim() : newProjDomain) || 'long-term observatory';
    const newProj = {
      id: projectId,
      name: newProjTitle,
      title: newProjTitle,
      description: newProjDesc || 'Project details pending data updates.',
      organization: newProjCollab || 'IISER Tirupati Bird Lab',
      project_type: newProjCategory,
      project_category: effectiveCategory,
      default_confidence: Number(newProjDefaultConf),
      public_visible: newProjPublic,
      stations_count: 0,
      species_count: 0,
      total_detections: 0,
      image_url: newProjImage || null
    };

    let createdProj: any = null;
    try {
      createdProj = await apiFetch('/api/db/projects', {
        method: 'POST',
        body: JSON.stringify(newProj)
      }, currentUser);
    } catch (err: any) {
      alert('Error creating project: ' + err.message);
      return;
    }

    const finalProjectId = createdProj?.id || projectId;
    setProjectsList(prev => [...prev, mapDbProjectToItem({ ...newProj, ...(createdProj || {}), id: finalProjectId })]);

    if (newProjShapefile) {
      try {
        await apiFetch('/api/db/shapefiles', {
          method: 'POST',
          body: JSON.stringify({
            targetId: finalProjectId,
            projectId: finalProjectId,
            targetType: 'project',
            name: newProjTitle,
            habitat: newProjCategory,
            geojson: newProjShapefile.geojson,
            centroid: newProjShapefile.centroid
          })
        }, currentUser);
      } catch (err) {
        console.error('Failed to save project shapefile:', err);
      }
      setNewProjShapefile(null);
    }

    setNewProjId('');
    setNewProjTitle('');
    setNewProjTag('');
    setNewProjCollab('');
    setNewProjDesc('');
    setNewProjImage('');
    setNewProjCategory('PAM');
    showNotification(`New project "${newProjTitle}" created successfully!`);
  };

  const handleToggleProjectVisibility = async (proj: ProjectItem, makePublic: boolean) => {
    setIsUpdatingVisibility(true);
    try {
      await apiFetch('/api/db/projects', {
        method: 'PUT',
        body: JSON.stringify({
          id: proj.id,
          public_visible: makePublic
        })
      }, currentUser);

      setProjectsList(prev => prev.map(p => p.id === proj.id ? { ...p, publicVisible: makePublic } : p));
      showNotification(
        makePublic
          ? `Project "${proj.title}" is now PUBLIC (everyone can view it).`
          : `Project "${proj.title}" is now PRIVATE (only Admin & assigned Project/Site Managers can view it).`
      );
    } catch (err: any) {
      alert('Error updating project visibility: ' + (err.message || 'Unknown error'));
    } finally {
      setIsUpdatingVisibility(false);
    }
  };

  const handleEditProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProj) return;

    const effectiveEditCategory = (editProjCategory === 'custom' ? editCustomProjCategory.trim() : editProjCategory) || 'long-term observatory';

    try {
      await apiFetch('/api/db/projects', {
        method: 'PUT',
        body: JSON.stringify({
          id: editingProj.id,
          name: editProjTitle,
          project_type: editProjType,
          project_category: effectiveEditCategory,
          description: editProjDesc,
          organization: editProjCollab,
          image_url: editProjImage || null,
          public_visible: editProjPublic
        })
      }, currentUser);
    } catch (err: any) {
      alert('Error updating project: ' + err.message);
      return;
    }

    setProjectsList(prev => prev.map(p => p.id === editingProj.id ? {
      ...p,
      title: editProjTitle,
      type: editProjType,
      projectCategory: effectiveEditCategory,
      description: editProjDesc,
      collaboration: editProjCollab,
      image: editProjImage || p.image,
      publicVisible: editProjPublic
    } : p));

    if (editProjShapefile) {
      try {
        await apiFetch('/api/db/shapefiles', {
          method: 'POST',
          body: JSON.stringify({
            targetId: editingProj.id,
            projectId: editingProj.id,
            targetType: 'project',
            name: editProjTitle,
            habitat: editProjType,
            geojson: editProjShapefile.geojson,
            centroid: editProjShapefile.centroid
          })
        }, currentUser);
      } catch (err) {
        console.error('Failed to save project shapefile:', err);
      }
      setEditProjShapefile(null);
    }

    setEditingProj(null);
    showNotification('Project updated successfully!');
  };

  // Handler: Register Site
  const handleRegisterSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentRole === 'Site Manager') {
      alert('Site Managers cannot register new sites.');
      return;
    }
    
    const targetProjId = selectedProjectId || newSiteProjId || getFilteredProjects()[0]?.id;
    if (!targetProjId || !permittedProjectIds.has(targetProjId)) {
      alert('You do not have permission to add a site to this project, or no project is selected.');
      return;
    }
    if (!newSiteId || !newRecorderId) {
      alert('Please provide both Site ID / Name and Recorder Hardware ID.');
      return;
    }

    const siteName = normalizeSiteCode(newSiteId).toUpperCase();
    // Normalize recorder ID (e.g., 'lc_01' -> 'LC_01', 'lc_o1' -> 'LC_01')
    const normalizedRecorderId = newRecorderId.trim().toUpperCase().replace(/_O([0-9])/i, '_0$1');
    const proj = projectsList.find(p => p.id === targetProjId);
    const projName = proj?.title || 'PAM Project';

    const siteLatitude = newSiteLat !== '' ? Number(newSiteLat) : null;
    const siteLongitude = newSiteLng !== '' ? Number(newSiteLng) : null;
    const isLantana = selectedProjectType === 'Lantana';

    // Keep Lantana and Common PAM site records in their separate tables.
    const newSite = isLantana ? {
      id: `${targetProjId}_${siteName}_${normalizedRecorderId}`,
      site_name: siteName,
      project_id: targetProjId,
      project_name: projName,
      recorder_id: normalizedRecorderId,
      lat: siteLatitude,
      long: siteLongitude,
      number_of_files: 0,
      number_of_hours: 0,
      total_size_bytes: 0
    } : {
      id: `${targetProjId}_${siteName}_${normalizedRecorderId}`,
      project_id: targetProjId,
      name: siteName,
      recorder_id: normalizedRecorderId,
      elevation: newSiteElev || '',
      status: 'Active',
      latitude: siteLatitude,
      longitude: siteLongitude
    };

    let savedSiteRecord: any = null;
    try {
      savedSiteRecord = await apiFetch('/api/db/sites', {
        method: 'POST',
        body: JSON.stringify({
          table: isLantana ? 'lantana_sites' : 'sites',
          ...newSite
        })
      }, currentUser);
    } catch (siteError: any) {
      alert('Error registering site: ' + siteError.message);
      return;
    }

    // Update only the selected dataset's local state using real DB row IDs.
    if (isLantana) {
      setlantanaSitesList(prev => {
        const filtered = prev.filter(s => s.id !== newSite.id);
        return [...filtered, newSite];
      });
    } else {
      const mappedSaved = savedSiteRecord?.id
        ? mapDbSiteToItem(savedSiteRecord)
        : {
            id: `${targetProjId}_${siteName}_${normalizedRecorderId}`,
            uniqueSiteId: `${targetProjId}_${siteName}_${normalizedRecorderId}`,
            projectId: targetProjId,
            name: siteName,
            elevation: newSiteElev || '',
            status: 'Active',
            latitude: siteLatitude ?? 0,
            longitude: siteLongitude ?? 0,
            recorderId: normalizedRecorderId,
            source: 'common' as const
          };
      setSitesList(prev => {
        const filtered = prev.filter(s =>
          s.id !== mappedSaved.id &&
          !(s.uniqueSiteId && mappedSaved.uniqueSiteId && s.uniqueSiteId === mappedSaved.uniqueSiteId)
        );
        return [...filtered, mappedSaved];
      });
    }

    if (newSiteShapefile) {
      const habitatToken = (normalizedRecorderId || siteName).split(/[-_/]/)[0];
      const detectedHabitat = isLantana ? (habitatToken === 'LI' ? 'LI' : habitatToken === 'CS' ? 'CS' : 'LC') : 'common';
      try {
        await apiFetch('/api/db/shapefiles', {
          method: 'POST',
          body: JSON.stringify({
            targetId: newSite.id,
            siteId: newSite.id,
            projectId: targetProjId,
            targetType: 'site',
            name: siteName,
            habitat: detectedHabitat,
            geojson: newSiteShapefile.geojson,
            centroid: newSiteShapefile.centroid
          })
        }, currentUser);
      } catch (err) {
        console.error('Failed to save site shapefile:', err);
      }
      setNewSiteShapefile(null);
    }

    setNewSiteId('');
    setNewRecorderId('LC_01');
    setNewSiteElev('');
    setNewSiteLat('');
    setNewSiteLng('');
    showNotification(`Recorder "${normalizedRecorderId}" and Site "${siteName}" registered successfully under ${targetProjId}!`);
  };

  const handleAddSpeciesEcology = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSciName || !newComName) return;

    const record: any = {
      scientific_name: newSciName,
      common_name: newComName,
      iucn_status: newIucn,
      guild: newGuild,
      habitat: newHabitat,
      foraging_stratum: newStratum,
      endemic_status: newEndemic
    };

    if (newImgLink) record.image_link = newImgLink;
    if (newAudioLink) record.audio_link = newAudioLink;

    try {
      await apiFetch('/api/db/ecology', {
        method: 'POST',
        body: JSON.stringify(record)
      }, currentUser);
    } catch (error: any) {
      alert('Error saving species trait entry: ' + error.message);
      return;
    }

    setSpeciesEcologyList(prev => [record, ...prev.filter(s => s.scientific_name !== newSciName)]);
    setUnmappedSpecies(prev => prev.filter(name => name.toLowerCase() !== newComName.toLowerCase()));
    setNewSciName('');
    setNewComName('');
    setNewImgLink('');
    setNewAudioLink('');
    showNotification(`Species trait record for "${newComName}" saved successfully!`);
  };

  const handleDeleteSite = async (site: SiteItem) => {
    const isManager = currentRole === 'Project Manager';
    const confirmPrompt = isManager
      ? `Submit a deletion request for site "${site.name}" to the Administrator for approval?`
      : `Move site "${site.name}" and all associated detections to Recycle Bin? (Retained safely for 30 days).`;

    if (!confirm(confirmPrompt)) return;

    try {
      const res = await apiFetch(`/api/db/sites?id=${site.id}`, { method: 'DELETE' }, currentUser);
      if (res?.pendingApproval) {
        showNotification(`Deletion request for site "${site.name}" submitted to Administrator for approval.`);
      } else {
        setSitesList(prev => prev.filter(s => s.id !== site.id));
        setlantanaSitesList(prev => prev.filter(s => s.id !== site.id));
        showNotification(`Site "${site.name}" moved to Recycle Bin (30-day retention).`);
      }
    } catch (err: any) {
      alert('Error deleting site: ' + err.message);
    }
  };

  const handleEditSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSite) return;

    const latitude = editSiteLat !== '' ? Number(editSiteLat) : null;
    const longitude = editSiteLng !== '' ? Number(editSiteLng) : null;
    const isLantana = editingSite.source === 'Lantana';
    const siteUpdate = isLantana
      ? { site_name: editSiteName, lat: latitude, long: longitude }
      : { name: editSiteName, elevation: editSiteElev, latitude, longitude, project_id: editSiteProjId, recorder_id: editRecorderId || null };

    try {
      await apiFetch('/api/db/sites', {
        method: 'PUT',
        body: JSON.stringify({
          table: isLantana ? 'lantana_sites' : 'sites',
          id: editingSite.id,
          ...siteUpdate
        })
      }, currentUser);
    } catch (err: any) {
      alert('Error updating site: ' + err.message);
      return;
    }

    if (isLantana) {
      setlantanaSitesList(prev => prev.map(s => s.id === editingSite.id ? {
        ...s, site_name: editSiteName, lat: latitude, long: longitude
      } : s));
    } else {
      setSitesList(prev => prev.map(s => s.id === editingSite.id ? {
        ...s, name: editSiteName, elevation: editSiteElev,
        latitude: latitude ?? 13.58, longitude: longitude ?? 75.64, projectId: editSiteProjId,
        recorderId: editRecorderId || s.recorderId
      } : s));
    }

    if (editSiteShapefile) {
      const habitatToken = (editRecorderId || editSiteName).split(/[-_/]/)[0];
      const detectedHabitat = isLantana ? (habitatToken === 'LI' ? 'LI' : habitatToken === 'CS' ? 'CS' : 'LC') : 'common';
      try {
        await apiFetch('/api/db/shapefiles', {
          method: 'POST',
          body: JSON.stringify({
            targetId: editingSite.id,
            siteId: editingSite.id,
            projectId: editingSite.projectId,
            targetType: 'site',
            name: editSiteName,
            habitat: detectedHabitat,
            geojson: editSiteShapefile.geojson,
            centroid: editSiteShapefile.centroid
          })
        }, currentUser);
      } catch (err) {
        console.error('Failed to save site shapefile:', err);
      }
      setEditSiteShapefile(null);
    }

    setEditingSite(null);
    showNotification('Site and recorder details updated successfully!');
  };

  const handleDeleteProject = async (projectId: string) => {
    const isManager = currentRole === 'Project Manager';
    const confirmPrompt = isManager
      ? `Submit a deletion request for project "${projectId}" to the Administrator for approval?`
      : `Move project "${projectId}" to Recycle Bin? (All associated sites and detections will be preserved in Recycle Bin for 30 days).`;

    if (!confirm(confirmPrompt)) return;

    try {
      const res = await apiFetch(`/api/db/projects?id=${projectId}`, { method: 'DELETE' }, currentUser);
      if (res?.pendingApproval) {
        showNotification(`Deletion request submitted to Administrator for approval.`);
      } else {
        setProjectsList(prev => prev.filter(p => p.id !== projectId));
        showNotification(`Project "${projectId}" moved to Recycle Bin (30-day retention).`);
      }
    } catch (err: any) {
      alert('Error deleting project: ' + err.message);
    }
  };

  const loadNotifications = async () => {
    setIsNotificationsLoading(true);
    try {
      const res = await apiFetch('/api/db/notifications', {}, currentUser);
      if (res && Array.isArray(res.notifications)) {
        setNotificationsList(res.notifications);
      }
    } catch (err) {
      console.error('Failed to load notifications:', err);
    } finally {
      setIsNotificationsLoading(false);
    }
  };

  const handleResolveNotification = async (notifId: number, approve: boolean) => {
    try {
      const res = await apiFetch('/api/db/notifications', {
        method: 'POST',
        body: JSON.stringify({ id: notifId, approve })
      }, currentUser);
      showNotification(res?.message || (approve ? 'Request approved and moved to Recycle Bin.' : 'Request rejected.'));
      await loadNotifications();
      await loadRecycleBin();
    } catch (err: any) {
      alert('Error resolving request: ' + err.message);
    }
  };

  const handleDismissNotification = async (notifId: number) => {
    try {
      await apiFetch(`/api/db/notifications?id=${notifId}`, { method: 'DELETE' }, currentUser);
      setNotificationsList(prev => prev.filter(n => n.id !== notifId));
      showNotification('Notification dismissed from view.');
    } catch (err: any) {
      alert('Error dismissing notification: ' + err.message);
    }
  };

  const loadRecycleBin = async () => {
    if (currentRole !== 'Admin') return;
    setIsRecycleBinLoading(true);
    try {
      const res = await apiFetch('/api/db/recycle-bin', {}, currentUser);
      if (res && Array.isArray(res.items)) {
        setRecycleBinList(res.items);
      }
    } catch (err) {
      console.error('Failed to load recycle bin:', err);
    } finally {
      setIsRecycleBinLoading(false);
    }
  };

  const handleRestoreBinItem = async (binId: string) => {
    if (currentRole !== 'Admin') return;
    setRestoringBinId(binId);
    try {
      const res = await apiFetch('/api/db/recycle-bin', {
        method: 'POST',
        body: JSON.stringify({ bin_id: binId })
      }, currentUser);
      showNotification(res?.message || 'Item restored successfully from Recycle Bin!');
      await loadRecycleBin();
      await loadNotifications();
      const [{ data: projs }, { data: sitesData }] = await Promise.all([
        supabase.from('projects').select('*').order('created_at', { ascending: false }),
        supabase.from('sites').select('*').order('created_at', { ascending: false })
      ]);
      if (projs) setProjectsList(projs.map(mapDbProjectToItem));
      if (sitesData) setSitesList(sitesData.map(mapDbSiteToItem));
    } catch (err: any) {
      alert('Error restoring item: ' + err.message);
    } finally {
      setRestoringBinId(null);
    }
  };

  const handlePermanentDelete = async (binId: string, title?: string) => {
    if (currentRole !== 'Admin') return;
    if (!confirm(`Are you sure you want to PERMANENTLY delete "${title || 'this item'}"? All underlying storage, audio files, and database records will be irrevocably purged.`)) {
      return;
    }
    setPurgingBinId(binId);
    try {
      const res = await apiFetch(`/api/db/recycle-bin?id=${encodeURIComponent(binId)}`, {
        method: 'DELETE'
      }, currentUser);
      showNotification(res?.message || 'Item permanently purged from storage and database.');
      await loadRecycleBin();
      await loadNotifications();
    } catch (err: any) {
      alert('Error permanently deleting item: ' + err.message);
    } finally {
      setPurgingBinId(null);
    }
  };

  const handlePurgeExpired = async () => {
    if (currentRole !== 'Admin') return;
    if (!confirm('Purge all items past the 30-day retention window? This will permanently delete and free storage.')) {
      return;
    }
    setIsRecycleBinLoading(true);
    try {
      const res = await apiFetch('/api/db/recycle-bin?purgeExpired=true', {
        method: 'DELETE'
      }, currentUser);
      showNotification(res?.message || 'Expired retention items purged successfully.');
      await loadRecycleBin();
      await loadNotifications();
    } catch (err: any) {
      alert('Error purging expired items: ' + err.message);
    } finally {
      setIsRecycleBinLoading(false);
    }
  };

  const renderShapefilesCard = (isStandaloneTab: boolean) => {
    return (
      <div className="p-6 md:p-8 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-6 text-xs">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <span className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                <Layers className="w-5 h-5" />
              </span>
              <div>
                <h3 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                  Project Shapefiles &amp; Boundary Overlays
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                    {shapefilesList.length} total
                  </span>
                </h3>
                <p className="text-slate-500 text-[11px]">
                  View, filter, inspect, and manage spatial boundary shapefiles / GeoJSON layers registered for each research project.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setIsUploadShapefileOpen(!isUploadShapefileOpen)}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold flex items-center gap-2 shadow-xs transition"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isUploadShapefileOpen ? 'Close Uploader' : 'Upload Shapefile'}</span>
            </button>
            <button
              type="button"
              onClick={loadShapefiles}
              disabled={isShapefilesLoading}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition"
              title="Refresh shapefiles manifest"
            >
              <RefreshCw className={`w-4 h-4 ${isShapefilesLoading ? 'animate-spin text-emerald-600' : ''}`} />
            </button>
          </div>
        </div>

        {/* Collapsible Upload Form */}
        {isUploadShapefileOpen && (
          <div className="p-5 rounded-2xl bg-emerald-50/40 border border-emerald-200/80 space-y-4 animate-in fade-in duration-200">
            <div className="flex items-center justify-between border-b border-emerald-100 pb-2.5">
              <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-700" />
                Register New Shapefile / GeoJSON Layer
              </h4>
              <button
                type="button"
                onClick={() => setIsUploadShapefileOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveNewShapefile} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Target Project */}
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Target Project</label>
                  <select
                    value={uploadShapefileProjId}
                    onChange={(e) => {
                      setUploadShapefileProjId(e.target.value);
                      const proj = projectsList.find(p => p.id === e.target.value);
                      if (proj?.type === 'Lantana') {
                        setUploadShapefileHabitat('LC');
                      } else {
                        setUploadShapefileHabitat('common');
                      }
                    }}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Select Project --</option>
                    {projectsList.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.id}) [{p.type || 'PAM'}]
                      </option>
                    ))}
                  </select>
                </div>

                {/* Boundary Scope */}
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Boundary Scope</label>
                  <select
                    value={uploadShapefileType}
                    onChange={(e) => setUploadShapefileType(e.target.value as 'project' | 'site')}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  >
                    <option value="project">Project Landscape (Whole Project Boundary)</option>
                    <option value="site">Site Boundary / Buffer Polygon (Single Site)</option>
                  </select>
                </div>

                {/* If Site Scope, site selector */}
                {uploadShapefileType === 'site' ? (
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Site Identifier</label>
                    <input
                      type="text"
                      placeholder="e.g. ATR_01 or site ID"
                      value={uploadShapefileSiteId}
                      onChange={(e) => setUploadShapefileSiteId(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Layer Label / Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Nilgiri Biosphere Boundary"
                      value={uploadShapefileName}
                      onChange={(e) => setUploadShapefileName(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}
              </div>

              {uploadShapefileType === 'site' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Layer Display Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Site Survey Polygon"
                      value={uploadShapefileName}
                      onChange={(e) => setUploadShapefileName(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Habitat / Category Tag</label>
                    <select
                      value={uploadShapefileHabitat}
                      onChange={(e) => setUploadShapefileHabitat(e.target.value as any)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                    >
                      <option value="common">Common PAM</option>
                      <option value="LC">Lantana Cleared (LC)</option>
                      <option value="LI">Lantana Invaded (LI)</option>
                      <option value="CS">Canopy Site (CS)</option>
                      <option value="live">Live Stream / Acoustic Array</option>
                    </select>
                  </div>
                </div>
              )}

              <ShapefileUploadField
                shapefile={uploadShapefileResult}
                onShapefileChange={setUploadShapefileResult}
                label="Upload Shapefile / GeoJSON Archive (.zip, .geojson, .kmz, .kml)"
                targetHabitat={uploadShapefileHabitat}
              />

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-emerald-100">
                <button
                  type="button"
                  onClick={() => setIsUploadShapefileOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!uploadShapefileResult || isSavingShapefile}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-xs disabled:opacity-50 flex items-center gap-2"
                >
                  {isSavingShapefile ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving Overlay...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Save Shapefile Overlay</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Filter and Search Bar */}
        <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Project Filter */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-extrabold text-slate-600 text-[11px] uppercase tracking-wider">Project:</span>
              <button
                type="button"
                onClick={() => setShapefileFilterProject('ALL')}
                className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 ${
                  shapefileFilterProject === 'ALL'
                    ? 'bg-[#1f4d3a] text-white shadow-xs'
                    : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <span>All Projects</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                  shapefileFilterProject === 'ALL' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}>
                  {shapefilesList.length}
                </span>
              </button>

              {projectsList.map(proj => {
                const count = projectShapefileCounts[proj.id] || 0;
                const isSelected = shapefileFilterProject.toLowerCase() === proj.id.toLowerCase();
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => setShapefileFilterProject(proj.id)}
                    className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[#1f4d3a] text-white shadow-xs'
                        : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                    }`}
                  >
                    <span className="max-w-[130px] truncate">{proj.title}</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Scope Filter & Search */}
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={shapefileFilterScope}
                onChange={(e) => setShapefileFilterScope(e.target.value as any)}
                className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-slate-800 font-bold focus:outline-none"
              >
                <option value="ALL">All Scopes</option>
                <option value="project">Project Landscapes</option>
                <option value="site">Site Boundaries</option>
              </select>

              <div className="relative min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search shapefiles..."
                  value={shapefileSearchQuery}
                  onChange={(e) => setShapefileSearchQuery(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-slate-900 font-medium focus:outline-none focus:border-emerald-500"
                />
                {shapefileSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setShapefileSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Shapefiles Table / Cards */}
        {isShapefilesLoading ? (
          <div className="py-12 flex flex-col items-center justify-center space-y-3 text-slate-500">
            <RefreshCw className="w-6 h-6 animate-spin text-emerald-600" />
            <p className="font-medium text-xs">Loading shapefiles repository...</p>
          </div>
        ) : filteredShapefiles.length === 0 ? (
          <div className="py-12 text-center space-y-3 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
            <Layers className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="space-y-1">
              <h4 className="font-extrabold text-slate-700 text-sm">No Shapefiles Found</h4>
              <p className="text-slate-400 text-xs max-w-sm mx-auto">
                {shapefileFilterProject !== 'ALL' || shapefileFilterScope !== 'ALL' || shapefileSearchQuery
                  ? 'No boundary layers match your active filters. Try resetting the project or search criteria.'
                  : 'No shapefiles have been registered yet. Upload a GeoJSON or shapefile archive to get started.'}
              </p>
            </div>
            {(shapefileFilterProject !== 'ALL' || shapefileFilterScope !== 'ALL' || shapefileSearchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setShapefileFilterProject('ALL');
                  setShapefileFilterScope('ALL');
                  setShapefileSearchQuery('');
                }}
                className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold hover:bg-slate-100 text-xs shadow-xs"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-black text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Layer / Shapefile</th>
                  <th className="py-3 px-4">Project</th>
                  <th className="py-3 px-4">Scope</th>
                  <th className="py-3 px-4">Centroid Coordinates</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredShapefiles.map((item) => {
                  const proj = getShapefileProject(item);
                  const isProjectScope = item.targetType === 'project';
                  const isDeleting = deletingShapefileId === (item.targetId || item.id);
                  const targetIdentifier = item.targetId || item.id;
                  const displayName = item.name || targetIdentifier;

                  return (
                    <tr key={targetIdentifier} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4">
                        <div className="space-y-0.5">
                          <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                            <span>{displayName}</span>
                            {item.habitat && (
                              <span className="font-mono text-[9px] uppercase px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                {item.habitat}
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            ID: <span className="text-slate-600 font-bold">{targetIdentifier}</span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        {proj ? (
                          <div className="space-y-0.5">
                            <span className="font-bold text-slate-800 block truncate max-w-[180px]">
                              {proj.title}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[9px] px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                                {proj.id}
                              </span>
                              <span className="text-[10px] text-slate-400 font-medium">
                                ({proj.type || 'PAM'})
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className="font-mono text-[10px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                            {item.projectId || 'Unassigned'}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${
                          isProjectScope
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        }`}>
                          <Layers className="w-3 h-3" />
                          <span>{isProjectScope ? 'Project Landscape' : 'Site Boundary'}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        {Array.isArray(item.centroid) && item.centroid.length === 2 ? (
                          <div className="flex items-center gap-1 font-mono text-[11px] text-slate-600">
                            <Globe className="w-3 h-3 text-slate-400" />
                            <span>
                              {Number(item.centroid[0]).toFixed(4)}°, {Number(item.centroid[1]).toFixed(4)}°
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[11px] font-mono">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-slate-500 text-[11px]">
                        {item.updated_at ? (
                          <span title={new Date(item.updated_at).toLocaleString()}>
                            {new Date(item.updated_at).toLocaleDateString()}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          {/* Inspect GeoJSON */}
                          <button
                            type="button"
                            onClick={() => handleInspectShapefile(item)}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 transition"
                            title="Inspect GeoJSON properties & structure"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {/* Direct Download */}
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await fetch(`/api/db/shapefiles?id=${encodeURIComponent(targetIdentifier)}`);
                                const data = await res.json();
                                if (data.geojson) {
                                  handleDownloadGeoJson(item, data.geojson);
                                } else {
                                  alert('GeoJSON content could not be retrieved.');
                                }
                              } catch (e: any) {
                                alert('Download error: ' + e.message);
                              }
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 transition"
                            title="Download GeoJSON file"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>

                          {/* Delete Shapefile - ADMIN ONLY */}
                          {currentRole === 'Admin' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteShapefile(item)}
                              disabled={isDeleting}
                              className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white transition disabled:opacity-50"
                              title="Delete shapefile permanently (Admin only)"
                            >
                              {isDeleting ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  const navItems = useMemo(() => [
    {
      id: 'upload',
      label: 'Batch CSV Ingestion',
      icon: Upload,
      badge: null,
    },
    {
      id: 'projects',
      label: 'Projects & Sites',
      icon: FolderPlus,
      badge: projectsList.length > 0 ? projectsList.length : null,
      badgeColor: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    },
    {
      id: 'shapefiles',
      label: 'Project Shapefiles',
      icon: Layers,
      badge: shapefilesList.length > 0 ? shapefilesList.length : null,
      badgeColor: 'bg-slate-100 text-slate-700 border border-slate-200',
    },
    {
      id: 'species',
      label: 'Species Catalog',
      icon: Bird,
      badge: null,
    },
    {
      id: 'detections',
      label: 'Detections Audit',
      icon: Database,
      badge: null,
    },
    {
      id: 'notifications',
      label: 'Notifications & Audit',
      icon: Bell,
      badge: notificationsList.filter(n => n.status === 'pending').length > 0 
        ? notificationsList.filter(n => n.status === 'pending').length 
        : null,
      badgeColor: 'bg-rose-600 text-white animate-pulse',
    },
    ...(currentRole === 'Admin' ? [{
      id: 'recycle_bin',
      label: 'Recycle Bin (30d)',
      icon: Trash2,
      badge: recycleBinList.length > 0 ? recycleBinList.length : null,
      badgeColor: 'bg-amber-500 text-slate-950 font-bold',
    }] : []),
  ], [projectsList.length, shapefilesList.length, notificationsList, recycleBinList.length, currentRole]);

  return (
    <div className="space-y-5 pb-12 font-sans">
      {/* Header Banner - Compact & Clean */}
      <div className="px-5 py-4 rounded-xl bg-[#ffffff] border border-[#dde1dc] shadow-2xs">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#f5f6f4] border border-[#dde1dc] text-[#1f4d3a] font-mono font-bold text-[10px]">
            <Database className="w-3 h-3" />
            <span>INSTITUTIONAL ADMINISTRATION</span>
          </div>
          <h1 className="text-lg md:text-xl font-serif font-bold tracking-tight text-[#1a1f1c]">
            Admin Console
          </h1>
          <p className="text-[#5a635d] text-xs max-w-3xl leading-relaxed">
            Ingest batch BirdNET CSV detection sheets, parse SD card archives, manage survey projects, register site coordinates, and curate species ecological records.
          </p>
        </div>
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
                Admin Menu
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
                        <span className={`w-2 h-2 rounded-full block ${
                          item.badgeColor && (item.badgeColor.includes('rose') || item.badgeColor.includes('red')) 
                            ? 'bg-rose-500 animate-pulse' 
                            : 'bg-emerald-600'
                        }`} />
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

          {successMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

      {/* TAB 1: Batch Files & Ingestion Engine */}
      {activeTab === 'upload' && (
        <div className="p-8 bg-white border border-slate-200 shadow-sm space-y-6 relative overflow-hidden">
          {/* Simple Loading Progress Indicator Overlay */}
          {isUploading && (
            <div className="absolute inset-0 z-20 bg-white/90 backdrop-blur-sm rounded-2xl flex flex-col items-center justify-center p-6 animate-in fade-in duration-200">
              <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-lg max-w-sm w-full flex flex-col items-center text-center space-y-4">
                <Loader2 className="w-8 h-8 text-emerald-600 animate-spin" />

                <div className="space-y-1 w-full">
                  <h3 className="text-sm font-bold text-slate-800">
                    Ingesting Detections...
                  </h3>
                  {uploadingFileName && (
                    <p className="text-[11px] text-slate-500 font-mono truncate px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                      {uploadingFileName}
                    </p>
                  )}
                </div>

                {/* Progress Bar Container */}
                <div className="w-full space-y-1.5">
                  <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden border border-slate-200">
                    <div 
                      className="bg-emerald-600 h-full rounded-full transition-all duration-300 ease-out"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                  <div className="flex justify-between items-center text-[10px] font-mono text-slate-500">
                    <span>Progress</span>
                    <span className="font-semibold text-slate-700">{uploadProgress}%</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
              Batch BirdNET Acoustic Result Files & SD Card Ingestion Engine
            </h2>
            <span className="text-[10px] font-bold px-2.5 py-1 rounded-xl bg-slate-100 text-slate-700">Filename Code Parser</span>
          </div>

          <form onSubmit={handleBatchUploadSubmit} className="space-y-5 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="font-extrabold text-slate-700 block mb-1.5">1. Dataset Type</label>
                <select
                  value={selectedUploadProjectType}
                  onChange={(e) => {
                    const newType = e.target.value as 'Lantana' | 'Common';
                    setSelectedUploadProjectType(newType);
                    const projects = newType === 'Lantana'
                      ? projectsList.filter(p => p.type === 'Lantana')
                      : projectsList.filter(p => p.type === 'PAM');
                    const validProjects = projects.filter(p => permittedProjectIds.has(p.id));
                    setSelectedUploadProjId(validProjects[0]?.id || '');
                    setSelectedUploadSiteId('');
                    setSelectedUploadRecorderId('');
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                >
                  <option value="Common">Common PAM Project</option>
                  <option value="Lantana">Lantana Project</option>
                </select>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1.5">2. Target Project</label>
                <select
                  value={selectedUploadProjId}
                  onChange={(e) => {
                    setSelectedUploadProjId(e.target.value);
                    setSelectedUploadSiteId('');
                    setSelectedUploadRecorderId('');
                  }}
                  disabled={getUploadProjects().length === 0}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                >
                  {getUploadProjects().length === 0 ? (
                    <option value="">No assigned projects</option>
                  ) : (
                    getUploadProjects().map(p => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1.5">3. Target Site Node</label>
                <select
                  value={selectedUploadSiteId}
                  onChange={(e) => {
                    setSelectedUploadSiteId(e.target.value);
                    setSelectedUploadRecorderId('');
                  }}
                  disabled={!selectedUploadProjId || getUploadSites().length === 0}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                >
                  {getUploadSites().length === 0 ? (
                    <option value="">No registered sites in this project</option>
                  ) : (
                    getUploadSites().map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} {s.recorderCount && s.recorderCount > 1 ? `(${s.recorderCount} Recorders)` : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-extrabold text-slate-700">4. Target Recorder Hardware</label>
                  {isCustomUploadRecorder && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCustomUploadRecorder(false);
                        const recs = getUploadRecorders();
                        if (recs.length > 0) setSelectedUploadRecorderId(recs[0]);
                      }}
                      className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold underline cursor-pointer"
                    >
                      &larr; Choose from list
                    </button>
                  )}
                </div>
                {isCustomUploadRecorder ? (
                  <input
                    type="text"
                    required
                    placeholder="e.g. REC_01 or LC_01"
                    value={customUploadRecorderId}
                    onChange={(e) => {
                      setCustomUploadRecorderId(e.target.value);
                      setSelectedUploadRecorderId(e.target.value);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold focus:outline-none focus:border-indigo-500"
                  />
                ) : (
                  <select
                    value={selectedUploadRecorderId}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setIsCustomUploadRecorder(true);
                        setCustomUploadRecorderId('');
                        setSelectedUploadRecorderId('');
                      } else {
                        setSelectedUploadRecorderId(e.target.value);
                      }
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold focus:outline-none focus:border-indigo-500"
                  >
                    {getUploadRecorders().map(r => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                    <option value="__custom__">+ Enter Custom Recorder ID...</option>
                  </select>
                )}
              </div>
            </div>

            <div className="p-8 rounded-2xl border-2 border-dashed border-slate-300 hover:border-indigo-500 bg-slate-50 text-center space-y-3 transition cursor-pointer relative">
              <Upload className="w-8 h-8 text-indigo-600 mx-auto" />
              <div>
                <div className="font-extrabold text-slate-900">Select or Drag BirdNET CSV / Audio Files Here</div>
                <p className="text-[11px] text-slate-500 font-medium mt-1">
                  Supports <code className="bg-slate-200 px-1 py-0.5 rounded font-mono">.BirdNET.results.csv</code>, <code className="bg-slate-200 px-1 py-0.5 rounded font-mono">.txt</code>, and raw audio files.
                </p>
              </div>
              <input
                type="file"
                multiple
                accept=".csv,.txt,.wav,.mp3"
                onChange={handleCsvFilePicker}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </div>



            {uploadFiles.length > 0 && (
              <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>Selected Files: {uploadFiles.length} file(s)</span>
                  {parsedSiteCode && (
                    <span className="text-[10px] font-mono bg-indigo-200 text-indigo-900 px-2 py-0.5 rounded-md">
                      Parsed Site Code: {parsedSiteCode}
                    </span>
                  )}
                </div>
                <ul className="max-h-32 overflow-y-auto space-y-1 font-mono text-[11px] text-slate-600">
                  {uploadFiles.map((f, i) => (
                    <li key={i} className="truncate">• {f.name} ({(f.size / 1024).toFixed(1)} KB)</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 flex items-center justify-end">
              <button
                type="submit"
                disabled={uploadFiles.length === 0}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black shadow-md shadow-indigo-600/20"
              >
                Ingest & Process Batch PAM Dataset
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: Projects & Site Coordinates */}
      {activeTab === 'projects' && (
        <div className="space-y-6">
          {/* Create Project Card (Admin Only) */}
          {currentRole === 'Admin' && (
          <div className="p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <FolderPlus className="w-4 h-4 text-emerald-600" /> Create New Research Project
            </h3>

            <form onSubmit={handleCreateProject} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Project ID</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. pulicat_wetland"
                    value={newProjId}
                    onChange={(e) => setNewProjId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[10px] text-slate-500 mt-1 font-mono">
                    {newProjId.trim()
                      ? `Saved ID: ${normalizeProjectId(newProjId) || 'invalid'}`
                      : 'Lowercase letters, numbers, and underscores only (no hyphens)'}
                  </p>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Project Title</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Shola Forest Bird Survey"
                    value={newProjTitle}
                    onChange={(e) => setNewProjTitle(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Lead Collaboration</label>
                  <input
                    type="text"
                    placeholder="e.g. IISER Tirupati Bird Lab"
                    value={newProjCollab}
                    onChange={(e) => setNewProjCollab(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Type of Dashboard</label>
                  <select
                    value={newProjCategory}
                    onChange={(e) => {
                      const val = e.target.value as any;
                      setNewProjCategory(val);
                      if (val === 'Lantana') {
                        setNewProjDomain('restoration');
                        setNewProjDefaultConf(0.7);
                      } else {
                        setNewProjDomain('long-term observatory');
                        setNewProjDefaultConf(0.5);
                      }
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  >
                    <option value="PAM">Common PAM Dashboard</option>
                    <option value="Lantana">Restoration Dashboard (Lantana)</option>
                    <option value="Live">Live Real-time Dashboard</option>
                  </select>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Type of Project</label>
                  <select
                    value={newProjDomain}
                    onChange={(e) => {
                      const dom = e.target.value;
                      setNewProjDomain(dom);
                      if (dom === 'restoration') setNewProjDefaultConf(0.7);
                      else setNewProjDefaultConf(0.5);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  >
                    <option value="restoration">Restoration</option>
                    <option value="long-term observatory">Long-term Observatory</option>
                    <option value="campus biodiversity">Campus Biodiversity</option>
                    <option value="wetland monitoring">Wetland / Waterbird Monitoring</option>
                    <option value="urban observatory">Urban Bird Observatory</option>
                    <option value="exploratory project">Exploratory Project</option>
                    <option value="custom">+ Add Custom Project Type...</option>
                  </select>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Project Visibility</label>
                  <select
                    value={newProjPublic ? 'public' : 'private'}
                    onChange={(e) => setNewProjPublic(e.target.value === 'public')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-500"
                  >
                    <option value="public">🌐 Public — Visible to Everyone</option>
                    <option value="private">🔒 Private — Admin &amp; Assigned Managers Only</option>
                  </select>
                </div>

                {newProjDomain === 'custom' && (
                  <div className="md:col-span-3">
                    <label className="font-extrabold text-emerald-800 block mb-1">Enter Custom Project Type</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Sacred Grove Sanctuary or Forest Canopy Study"
                      value={customProjDomain}
                      onChange={(e) => setCustomProjDomain(e.target.value)}
                      className="w-full bg-emerald-50/50 border-2 border-emerald-300 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                )}

                <div className="md:col-span-3">
                  <label className="font-extrabold text-slate-700 block mb-1">Project Image URL (Optional)</label>
                  <input
                    type="text"
                    placeholder="https://images.unsplash.com/... or /Shola_Trust.png"
                    value={newProjImage}
                    onChange={(e) => setNewProjImage(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-medium focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Description</label>
                <textarea
                  rows={2}
                  placeholder="Project monitoring objectives and landscape overview..."
                  value={newProjDesc}
                  onChange={(e) => setNewProjDesc(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-900 font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>

              <ShapefileUploadField
                shapefile={newProjShapefile}
                onShapefileChange={setNewProjShapefile}
                label="Project Landscape Shapefile / GeoJSON (.zip, .geojson)"
                targetHabitat={newProjCategory === 'Lantana' ? 'LC' : 'common'}
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-md shadow-emerald-600/20"
                >
                  Create Project Entry
                </button>
              </div>
            </form>
          </div>
          )}

          {/* Active PAM Projects Directory */}
          <div className="p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center justify-between border-b border-slate-100 pb-3">
              <span className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-indigo-600" /> Active PAM Research Projects Directory ({projectsList.filter(p => permittedProjectIds.has(p.id)).length})
              </span>
            </h3>

            <div className="space-y-3">
              {projectsList.filter(p => permittedProjectIds.has(p.id)).map(p => {
                const projShapefiles = shapefilesList.filter(s => {
                  const proj = getShapefileProject(s);
                  return proj?.id.toLowerCase() === p.id.toLowerCase();
                });

                return (
                  <div key={p.id} className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">{p.id}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono" title="Type of Dashboard">
                            Dashboard: {p.type === 'Lantana' ? 'Restoration' : p.type === 'Live' ? 'Live' : 'PAM'}
                          </span>
                          {(() => {
                            const cat = p.projectCategory || (p.type === 'Lantana' ? 'restoration' : 'long-term observatory');
                            const style = getProjectTypeStyle(cat);
                            return (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded border font-mono whitespace-nowrap shrink-0 inline-flex items-center leading-none ${style.className}`}
                                style={{
                                  backgroundColor: style.bgHex,
                                  color: style.textHex,
                                  borderColor: style.borderHex,
                                }}
                                title="Type of Project"
                              >
                                Type: {formatProjectTypeLabel(cat)}
                              </span>
                            );
                          })()}
                          {p.publicVisible !== false ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Globe className="w-3 h-3" /> Public
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              <Lock className="w-3 h-3" /> Private
                            </span>
                          )}
                          <h4 className="font-extrabold text-slate-900 text-sm">{p.title}</h4>
                        </div>
                        <p className="text-slate-500 text-[11px] font-medium">{p.description}</p>
                        <div className="text-[10px] text-slate-400 font-mono">Lead: {p.collaboration || 'IISER Tirupati Bird Lab'}</div>
                      </div>
                      <div className="flex items-center gap-2 self-end md:self-center shrink-0 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleToggleProjectVisibility(p, p.publicVisible === false)}
                          className={`px-3 py-1.5 rounded-xl font-extrabold flex items-center gap-1.5 transition border ${
                            p.publicVisible !== false
                              ? 'bg-emerald-50 hover:bg-amber-50 text-emerald-800 hover:text-amber-800 border-emerald-200 hover:border-amber-200'
                              : 'bg-amber-50 hover:bg-emerald-50 text-amber-800 hover:text-emerald-800 border-amber-200 hover:border-emerald-200'
                          }`}
                          title="Click to toggle Public / Private visibility"
                        >
                          {p.publicVisible !== false ? <Globe className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                          <span>{p.publicVisible !== false ? 'Public (Make Private)' : 'Private (Make Public)'}</span>
                        </button>
                        <button
                          onClick={() => {
                            setEditingProj(p);
                            setEditProjTitle(p.title);
                            setEditProjType(p.type || 'PAM');
                            const domain = p.projectCategory || (p.type === 'Lantana' ? 'restoration' : 'long-term observatory');
                            const standardDomains = ['restoration', 'long-term observatory', 'campus biodiversity', 'wetland monitoring', 'urban bird observatory', 'exploratory project'];
                            if (standardDomains.includes(domain.toLowerCase())) {
                              setEditProjCategory(domain.toLowerCase());
                              setEditCustomProjCategory('');
                            } else {
                              setEditProjCategory('custom');
                              setEditCustomProjCategory(domain);
                            }
                            setEditProjDesc(p.description || '');
                            setEditProjCollab(p.collaboration || '');
                            setEditProjImage(p.image || '');
                            setEditProjPublic(p.publicVisible !== false);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold flex items-center gap-1.5 transition"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit Project</span>
                        </button>
                        {currentRole === 'Admin' && (
                          <button
                            onClick={() => handleDeleteProject(p.id)}
                            className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white font-extrabold flex items-center gap-1.5 transition border border-rose-200 hover:border-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Project</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Shapefiles Registered for this Project */}
                    <div className="pt-3 border-t border-slate-200/80 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Registered Project Shapefiles &amp; Overlays ({projShapefiles.length})</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setUploadShapefileProjId(p.id);
                            setUploadShapefileType('project');
                            setUploadShapefileName(`${p.title} Landscape Boundary`);
                            setIsUploadShapefileOpen(true);
                            setActiveTab('shapefiles');
                          }}
                          className="text-[10px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 hover:underline"
                        >
                          <Upload className="w-3 h-3" />
                          <span>Upload Shapefile for {p.id}</span>
                        </button>
                      </div>

                      {projShapefiles.length === 0 ? (
                        <div className="text-[11px] text-slate-400 italic bg-white/70 p-3 rounded-xl border border-dashed border-slate-200 flex items-center justify-between">
                          <span>No boundary shapefiles registered for this project yet.</span>
                          <button
                            type="button"
                            onClick={() => {
                              setUploadShapefileProjId(p.id);
                              setUploadShapefileType('project');
                              setUploadShapefileName(`${p.title} Boundary`);
                              setIsUploadShapefileOpen(true);
                              setActiveTab('shapefiles');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-extrabold text-[10px] hover:bg-emerald-100 transition"
                          >
                            + Add Shapefile
                          </button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {projShapefiles.map(sf => {
                            const sfTargetId = sf.targetId || sf.id;
                            const sfName = sf.name || sfTargetId;
                            return (
                              <div
                                key={sfTargetId}
                                className="p-3 rounded-xl bg-white border border-slate-200/90 shadow-2xs flex items-center justify-between gap-3 hover:border-emerald-300 transition"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="font-extrabold text-slate-800 text-[11px] truncate flex items-center gap-1.5">
                                    <span className="truncate">{sfName}</span>
                                    {sf.habitat && (
                                      <span className="font-mono text-[9px] uppercase px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                                        {sf.habitat}
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-400 flex items-center gap-1 flex-wrap">
                                    <span className="text-emerald-700 font-semibold">{sf.targetType === 'project' ? 'Landscape Boundary' : 'Site Boundary'}</span>
                                    <span>•</span>
                                    <span className="text-slate-500 font-semibold">{sfTargetId}</span>
                                    {Array.isArray(sf.centroid) && sf.centroid.length === 2 && (
                                      <>
                                        <span>•</span>
                                        <span>{Number(sf.centroid[0]).toFixed(3)}°, {Number(sf.centroid[1]).toFixed(3)}°</span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleInspectShapefile(sf)}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 transition"
                                    title="Inspect GeoJSON properties"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        const res = await fetch(`/api/db/shapefiles?id=${encodeURIComponent(sfTargetId)}`);
                                        const data = await res.json();
                                        if (data.geojson) {
                                          handleDownloadGeoJson(sf, data.geojson);
                                        }
                                      } catch (e: any) {
                                        alert('Download error: ' + e.message);
                                      }
                                    }}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 transition"
                                    title="Download GeoJSON"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                  {currentRole === 'Admin' && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteShapefile(sf)}
                                      className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white transition"
                                      title="Delete shapefile permanently"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Project Shapefiles & Boundary Overlays Console */}
          {renderShapefilesCard(false)}

          {/* Register Site & Recorder Coordinates Card */}
          <div className="p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <MapPin className="w-4 h-4 text-indigo-600" /> Register Recorder Hardware GPS Coordinates under Site & Project
            </h3>

            <form onSubmit={handleRegisterSite} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Dataset Type</label>
                  <select
                    value={selectedProjectType}
                    onChange={(e) => setSelectedProjectType(e.target.value as 'Lantana' | 'Common')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold"
                  >
                    <option value="Lantana">Lantana Project</option>
                    <option value="Common">Common PAM Project</option>
                  </select>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Project</label>
                  <select
                    value={selectedProjectId}
                    onChange={(e) => {
                      setSelectedProjectId(e.target.value);
                      setNewSiteProjId(e.target.value);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold"
                  >
                    {getFilteredProjects().map(p => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))}
                  </select>
                  {(() => {
                    const activeP = projectsList.find(p => p.id === selectedProjectId);
                    if (!activeP) return null;
                    return (
                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono">
                          Dashboard: {activeP.type === 'Lantana' ? 'Restoration' : activeP.type === 'Live' ? 'Live' : 'PAM'}
                        </span>
                        {(() => {
                          const cat = activeP.projectCategory || (activeP.type === 'Lantana' ? 'restoration' : 'long-term observatory');
                          const style = getProjectTypeStyle(cat);
                          return (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border font-mono whitespace-nowrap shrink-0 inline-flex items-center leading-none ${style.className}`}
                              style={{
                                backgroundColor: style.bgHex,
                                color: style.textHex,
                                borderColor: style.borderHex,
                              }}
                            >
                              Type: {formatProjectTypeLabel(cat)}
                            </span>
                          );
                        })()}
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Site ID Code / Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. A11_01 or ATR_01"
                    value={newSiteId}
                    onChange={(e) => setNewSiteId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold"
                  />
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Recorder Hardware ID</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. LC_01 or 1"
                    value={newRecorderId}
                    onChange={(e) => setNewRecorderId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Recorder Latitude (°N)</label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={newSiteLat}
                    onChange={(e) => setNewSiteLat(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-mono text-slate-900 font-bold"
                  />
                </div>
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Recorder Longitude (°E)</label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={newSiteLng}
                    onChange={(e) => setNewSiteLng(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-mono text-slate-900 font-bold"
                  />
                </div>
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">
                    Elevation <span className="font-normal text-slate-400">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 920m (Optional)"
                    value={newSiteElev}
                    onChange={(e) => setNewSiteElev(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-slate-900 font-bold"
                  />
                </div>
              </div>

              <ShapefileUploadField
                shapefile={newSiteShapefile}
                onShapefileChange={setNewSiteShapefile}
                label="Site Boundary Shapefile / GeoJSON (.zip, .geojson)"
                targetHabitat={
                  selectedProjectType === 'Lantana'
                    ? (newRecorderId.toUpperCase().startsWith('LI') ? 'LI' : newRecorderId.toUpperCase().startsWith('CS') ? 'CS' : 'LC')
                    : 'common'
                }
                onCentroidExtracted={(lat, lng) => {
                  if (newSiteLat === '') setNewSiteLat(lat);
                  if (newSiteLng === '') setNewSiteLng(lng);
                }}
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black shadow-md shadow-indigo-600/20"
                >
                  Register Recorder GPS Coordinates
                </button>
              </div>
            </form>
          </div>

          {/* Registered Sites List */}
          <div className="p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <MapPin className="w-4 h-4 text-slate-600" /> Field Sites Directory ({getFilteredSites().length})
            </h3>

            <div className="divide-y divide-slate-100">
              {getFilteredSites().map(s => {
                return (
                <div key={`${s.source}-${s.id}-${s.recorderId || 'none'}`} className="py-3 flex items-center justify-between">
                  <div>
                    <div className="font-extrabold text-slate-900">{s.name} <span className="font-mono text-[10px] text-slate-400">({s.id})</span></div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      Recorder: {s.recorderId || 'Not registered'} · GPS: {s.latitude != null ? `${s.latitude}°N` : 'N/A'}, {s.longitude != null ? `${s.longitude}°E` : 'N/A'}{s.elevation ? ` · Elev: ${s.elevation}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSite(s);
                        setEditSiteName(s.name);
                        setEditSiteElev(s.elevation || '');
                        setEditSiteLat(s.latitude || 13.58);
                        setEditSiteLng(s.longitude || 75.64);
                        setEditSiteProjId(s.projectId);
                        setEditRecorderId(s.recorderId || '');
                      }}
                      className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 transition"
                      title="Edit Site Coordinates"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    {currentRole === 'Admin' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteSite(s)}
                        className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:bg-rose-600 hover:text-white transition"
                        title="Delete site from directory"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB: Dedicated Project Shapefiles Repository */}
      {activeTab === 'shapefiles' && (
        <div className="space-y-6">
          {renderShapefilesCard(true)}
        </div>
      )}

      {/* TAB 3: Species Ecology Curator */}
      {activeTab === 'species' && (
        <div className="space-y-6 text-xs font-sans">
          {/* Top Bar Banner with Unmapped Taxa Scrolling Alert Ticker */}
          {unmappedSpecies.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/30 text-amber-900 flex items-center gap-3 overflow-hidden shadow-sm">
              <span className="p-1.5 rounded-xl bg-amber-500 text-slate-950 font-black text-[10px] uppercase tracking-wider flex-shrink-0 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" /> Unmapped Taxa Detected ({unmappedSpecies.length})
              </span>
              <div className="overflow-hidden whitespace-nowrap w-full">
                <div className="inline-block animate-marquee font-mono text-[11px] font-bold text-amber-800 space-x-6">
                  {unmappedSpecies.map((sp, idx) => (
                    <span key={idx} className="inline-flex items-center gap-1 bg-amber-100/80 px-2 py-0.5 rounded-lg border border-amber-200">
                      ⚠️ <strong className="text-slate-900 font-extrabold">{sp}</strong> needs ecology trait curation
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Column: Form to Add/Curate Species Trait */}
            <div className="p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                <Bird className="w-4 h-4 text-emerald-600" /> Curate Avian Trait Entry
              </h3>

              <form onSubmit={handleAddSpeciesEcology} className="space-y-3">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Scientific Species Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Coracias benghalensis"
                    value={newSciName}
                    onChange={(e) => setNewSciName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Common English Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Indian Roller"
                    value={newComName}
                    onChange={(e) => setNewComName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-extrabold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">IUCN Status</label>
                    <select
                      value={newIucn}
                      onChange={(e) => setNewIucn(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-bold text-slate-900"
                    >
                      <option value="LC">LC (Least Concern)</option>
                      <option value="NT">NT (Near Threatened)</option>
                      <option value="VU">VU (Vulnerable)</option>
                      <option value="EN">EN (Endangered)</option>
                      <option value="CR">CR (Critically Endangered)</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Feeding Guild</label>
                    <input
                      type="text"
                      value={newGuild}
                      onChange={(e) => setNewGuild(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-bold text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Preferred Habitat</label>
                  <input
                    type="text"
                    value={newHabitat}
                    onChange={(e) => setNewHabitat(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Foraging Stratum</label>
                    <input
                      type="text"
                      value={newStratum}
                      onChange={(e) => setNewStratum(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-bold text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="font-extrabold text-slate-700 block mb-1">Endemic Status</label>
                    <input
                      type="text"
                      value={newEndemic}
                      onChange={(e) => setNewEndemic(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-bold text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Species Photo / Image URL</label>
                  <input
                    type="text"
                    placeholder="https://... or /birds/myna.jpg"
                    value={newImgLink}
                    onChange={(e) => setNewImgLink(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-medium"
                  />
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Avian Call Audio (.mp3 / .wav)</label>
                  <div className="space-y-1.5">
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={handleAudioFileUpload}
                      className="w-full text-[11px] text-slate-500 file:mr-2 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-extrabold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
                    />
                    {isUploadingAudio && <div className="text-[10px] text-indigo-600 font-extrabold animate-pulse">Uploading audio to species-audio-bucket...</div>}
                    {newAudioLink && (
                      <div className="text-[10px] font-mono text-emerald-600 truncate bg-emerald-50 p-1.5 rounded-lg border border-emerald-200">
                        🔊 {newAudioLink}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold shadow-md transition flex items-center justify-center gap-2 mt-2"
                >
                  <Bird className="w-4 h-4" /> Save Species Trait Entry
                </button>
              </form>
            </div>

            {/* Right Column: Database Table View */}
            <div className="lg:col-span-2 p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-indigo-600" /> Avian Ecology Database ({speciesEcologyList.length} Species)
                </h3>
              </div>

              <div className="overflow-x-auto max-h-[500px]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-400 font-extrabold text-[10px] uppercase">
                      <th className="pb-2">Taxon / Common Name</th>
                      <th className="pb-2">IUCN</th>
                      <th className="pb-2">Guild</th>
                      <th className="pb-2">Habitat</th>
                      <th className="pb-2">Endemic Status</th>
                      <th className="pb-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800">
                    {speciesEcologyList.map((sp, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="py-2.5">
                          <div className="font-extrabold text-slate-900">{sp.common_name}</div>
                          <div className="text-[10px] text-slate-400 font-mono italic">{sp.scientific_name}</div>
                        </td>
                        <td className="py-2.5">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                            sp.iucn_status === 'EN' || sp.iucn_status === 'CR' ? 'bg-rose-100 text-rose-800' :
                            sp.iucn_status === 'VU' || sp.iucn_status === 'NT' ? 'bg-amber-100 text-amber-800' :
                            'bg-emerald-100 text-emerald-800'
                          }`}>
                            {sp.iucn_status}
                          </span>
                        </td>
                        <td className="py-2.5 font-bold text-slate-700">{sp.guild}</td>
                        <td className="py-2.5 text-slate-600 truncate max-w-[150px]">{sp.habitat}</td>
                        <td className="py-2.5 font-bold text-indigo-600">{sp.endemic_status}</td>
                        <td className="py-2.5 text-right">
                          <button
                            onClick={() => {
                              setNewSciName(sp.scientific_name);
                              setNewComName(sp.common_name);
                              setNewIucn(sp.iucn_status || 'LC');
                              setNewGuild(sp.guild || 'Insectivore');
                              setNewHabitat(sp.habitat || '');
                              setNewStratum(sp.foraging_stratum || '');
                              setNewEndemic(sp.endemic_status || '');
                              setNewImgLink(sp.image_link || '');
                              setNewAudioLink(sp.audio_link || '');
                              showNotification(`Editing species traits for "${sp.common_name}"`);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white font-extrabold text-[11px] transition inline-flex items-center gap-1"
                          >
                            <Edit2 className="w-3 h-3" /> Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Project Modal */}
      {editingProj && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-xs my-auto">
            <div className="p-5 sm:p-6 bg-gradient-to-r from-[#022c22] via-[#0f172a] to-[#1e1b4b] text-white relative shrink-0">
              <button
                onClick={() => setEditingProj(null)}
                className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
              <h2 className="text-sm font-black tracking-tight">Edit Project: {editingProj.title}</h2>
              <p className="text-[10px] text-slate-300 font-medium">Modify existing project details and images.</p>
            </div>

            <form onSubmit={handleEditProject} className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 overscroll-contain">
              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={editProjTitle}
                  onChange={(e) => setEditProjTitle(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Type of Dashboard</label>
                  <select
                    value={editProjType}
                    onChange={(e) => setEditProjType(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                  >
                    <option value="PAM">Common PAM Dashboard</option>
                    <option value="Lantana">Restoration Dashboard (Lantana)</option>
                    <option value="Live">Live Real-time Dashboard</option>
                  </select>
                </div>

                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Type of Project</label>
                  <select
                    value={editProjCategory}
                    onChange={(e) => setEditProjCategory(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                  >
                    <option value="restoration">Restoration</option>
                    <option value="long-term observatory">Long-term Observatory</option>
                    <option value="campus biodiversity">Campus Biodiversity</option>
                    <option value="wetland monitoring">Wetland Monitoring</option>
                    <option value="urban bird observatory">Urban Bird Observatory</option>
                    <option value="exploratory project">Exploratory Project</option>
                    <option value="custom">+ Add Custom Project Type...</option>
                  </select>
                </div>
              </div>

              {editProjCategory === 'custom' && (
                <div className="animate-in fade-in duration-150">
                  <label className="font-extrabold text-slate-700 block mb-1">Specify Custom Project Type</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Grassland Restoration, Marine Ecology, etc."
                    value={editCustomProjCategory}
                    onChange={(e) => setEditCustomProjCategory(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Visibility Status</label>
                <select
                  value={editProjPublic ? 'public' : 'private'}
                  onChange={(e) => setEditProjPublic(e.target.value === 'public')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                >
                  <option value="public">🌐 Public (Everyone)</option>
                  <option value="private">🔒 Private (Admin &amp; Managers)</option>
                </select>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Description</label>
                <textarea
                  required
                  rows={3}
                  value={editProjDesc}
                  onChange={(e) => setEditProjDesc(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-medium focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Organization / Collaboration</label>
                <input
                  type="text"
                  required
                  value={editProjCollab}
                  onChange={(e) => setEditProjCollab(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Project Image URL (Optional)</label>
                <input
                  type="text"
                  placeholder="https://images.unsplash.com/... or /Shola_Trust.png"
                  value={editProjImage}
                  onChange={(e) => setEditProjImage(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-medium focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Existing Shapefiles for this project */}
              {(() => {
                const existingSf = shapefilesList.filter(s => {
                  const proj = getShapefileProject(s);
                  return proj?.id.toLowerCase() === editingProj.id.toLowerCase();
                });
                if (existingSf.length === 0) return null;
                return (
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <label className="font-extrabold text-slate-700 flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-emerald-600" />
                        <span>Current Registered Shapefiles ({existingSf.length})</span>
                      </span>
                    </label>
                    <div className="space-y-1.5">
                      {existingSf.map(sf => (
                        <div key={sf.targetId || sf.id} className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 text-[11px] truncate">{sf.name || sf.targetId}</div>
                            <div className="text-[10px] text-slate-400 font-mono truncate">{sf.targetType === 'project' ? 'Project Landscape' : 'Site Boundary'} • {sf.targetId || sf.id}</div>
                          </div>
                          {currentRole === 'Admin' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteShapefile(sf)}
                              className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[10px] font-bold flex items-center gap-1 transition shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete Shapefile</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <ShapefileUploadField
                shapefile={editProjShapefile}
                onShapefileChange={setEditProjShapefile}
                label="Update Landscape Shapefile (.zip, .geojson)"
                targetHabitat={editProjType === 'Lantana' ? 'LC' : 'common'}
              />

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2 sticky bottom-0 bg-white/95 backdrop-blur-xs py-2 mt-4 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingProj(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black shadow-md shadow-indigo-600/20"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Site Modal */}
      {editingSite && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-xs my-auto">
            <div className="p-5 sm:p-6 bg-gradient-to-r from-[#022c22] via-[#0f172a] to-[#1e1b4b] text-white relative shrink-0">
              <button
                onClick={() => setEditingSite(null)}
                className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
              <h2 className="text-sm font-black tracking-tight">Edit Site: {editingSite.id}</h2>
              <p className="text-[10px] text-slate-300 font-medium">Modify site description name, coordinates, and project scope.</p>
            </div>

            <form onSubmit={handleEditSite} className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 overscroll-contain">
              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Project Scope</label>
                <select
                  value={editSiteProjId}
                  onChange={(e) => setEditSiteProjId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold"
                >
                  {projectsList.map(p => (
                    <option key={p.id} value={p.id}>{p.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Site Description Name</label>
                <input
                  type="text"
                  required
                  value={editSiteName}
                  onChange={(e) => setEditSiteName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Recorder Name / ID</label>
                <input
                  type="text"
                  required
                  value={editRecorderId}
                  onChange={(e) => setEditRecorderId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Latitude (°N)</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={editSiteLat}
                    onChange={(e) => setEditSiteLat(e.target.value !== '' ? Number(e.target.value) : '')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-mono text-slate-900 font-bold"
                  />
                </div>
                <div>
                  <label className="font-extrabold text-slate-700 block mb-1">Longitude (°E)</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={editSiteLng}
                    onChange={(e) => setEditSiteLng(e.target.value !== '' ? Number(e.target.value) : '')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-mono text-slate-900 font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Elevation</label>
                <input
                  type="text"
                  value={editSiteElev}
                  onChange={(e) => setEditSiteElev(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-slate-900 font-bold"
                />
              </div>

              <ShapefileUploadField
                shapefile={editSiteShapefile}
                onShapefileChange={setEditSiteShapefile}
                label="Update Site Boundary Shapefile (.zip, .geojson)"
                targetHabitat={
                  editingSite.source === 'Lantana'
                    ? (editRecorderId.toUpperCase().startsWith('LI') ? 'LI' : editRecorderId.toUpperCase().startsWith('CS') ? 'CS' : 'LC')
                    : 'common'
                }
                onCentroidExtracted={(lat, lng) => {
                  if (editSiteLat === '') setEditSiteLat(lat);
                  if (editSiteLng === '') setEditSiteLng(lng);
                }}
              />

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2 sticky bottom-0 bg-white/95 backdrop-blur-xs py-2 mt-4 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingSite(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black shadow-md shadow-indigo-600/20"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 4: Detections Management */}
      {activeTab === 'detections' && (
        <div className="space-y-6">
          <div className="p-6 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-4 text-xs">
            <div className="flex flex-col gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-indigo-600" /> Offline Detections Database
                </h3>
                
                <div className="flex items-center gap-3">
                  <span className="text-[10px] font-mono text-slate-500">
                    {pamDetectionsList.length > 0 
                      ? `Page ${detectionPage + 1} (${filteredPamDetections.length} loaded)` 
                      : '0 records loaded'}
                  </span>
                  <select
                    value={detectionsTabScope}
                    onChange={(e) => {
                      setDetectionsTabScope(e.target.value as 'Lantana' | 'Common');
                      setPamSelectedProject('Select Project');
                      setPamSelectedSite('Select Site');
                      setPamSelectedRecorder('All');
                      setPamDetectionsList([]);
                      setDetectionPage(0);
                      setSelectedDetectionIds(new Set());
                    }}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 focus:outline-none"
                  >
                    <option value="Lantana">Lantana Offline Data</option>
                    <option value="Common">Common PAM Offline Data</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-col gap-1.5 w-full sm:w-auto min-w-[200px]">
                    <label className="text-[10px] font-black tracking-wider text-slate-500 uppercase">1. Select Project</label>
                    <select 
                      value={pamSelectedProject} 
                      onChange={e => {
                        setPamSelectedProject(e.target.value);
                        setPamSelectedSite('Select Site');
                        setPamSelectedRecorder('All');
                        setPamDetectionsList([]);
                        setDetectionPage(0);
                        setSelectedDetectionIds(new Set());
                      }} 
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-700 shadow-sm"
                    >
                      <option value="Select Project" disabled>Select a Project</option>
                      {scopedProjects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                  </div>
                  
                  <div className="flex flex-col gap-1.5 w-full sm:w-auto min-w-[200px]">
                    <label className="text-[10px] font-black tracking-wider text-slate-500 uppercase">2. Select Site</label>
                    <select 
                      value={pamSelectedSite} 
                      onChange={e => {
                        setPamSelectedSite(e.target.value);
                        setPamSelectedRecorder('All');
                        setPamDetectionsList([]);
                        setDetectionPage(0);
                        setSelectedDetectionIds(new Set());
                      }} 
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-700 shadow-sm disabled:opacity-50"
                      disabled={pamSelectedProject === 'Select Project'}
                    >
                      <option value="Select Site" disabled>Select a Site</option>
                      <option value="ALL_SITES">All Sites in Project (Entire Project)</option>
                      {scopedSites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 w-full sm:w-auto min-w-[150px]">
                    <label className="text-[10px] font-black tracking-wider text-slate-500 uppercase">3. Filter Recorder</label>
                    <select 
                      value={pamSelectedRecorder} 
                      onChange={e => {
                        setPamSelectedRecorder(e.target.value);
                        setPamDetectionsList([]);
                        setDetectionPage(0);
                        setSelectedDetectionIds(new Set());
                      }}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-700 shadow-sm disabled:opacity-50"
                      disabled={pamSelectedSite === 'Select Site' || pamSelectedSite === 'ALL_SITES' || isRecordersLoading}
                    >
                      {pamSelectedSite === 'Select Site' ? (
                        <option value="All" disabled>Select Site first</option>
                      ) : pamSelectedSite === 'ALL_SITES' ? (
                        <option value="All">All Recorders (Project-wide)</option>
                      ) : isRecordersLoading ? (
                        <option value="All" disabled>Loading...</option>
                      ) : (
                        <option value="All">All Recorders</option>
                      )}
                      {pamSelectedSite !== 'ALL_SITES' && availableRecorders.map(r => <option key={r} value={r as string}>{r as string}</option>)}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 w-full sm:w-auto min-w-[220px]">
                    <label className="text-[10px] font-black tracking-wider text-slate-500 uppercase flex items-center gap-1">
                      <Search className="w-3 h-3 text-indigo-500" /> 4. Search Species (Optional)
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={pamSearchSpecies}
                        onChange={e => {
                          setPamSearchSpecies(e.target.value);
                          setDetectionPage(0);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (pamSelectedSite !== 'Select Site') {
                              handleLoadDetections(0);
                            }
                          }
                        }}
                        placeholder="e.g. Peafowl, Bulbul, Dove..."
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-3 pr-8 py-2 font-bold text-slate-700 placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      />
                      {pamSearchSpecies && (
                        <button
                          type="button"
                          onClick={() => {
                            setPamSearchSpecies('');
                            setDetectionPage(0);
                            if (pamSelectedSite !== 'Select Site') {
                              handleLoadDetections(0, undefined, '');
                            }
                          }}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                          title="Clear search"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 w-full sm:w-auto min-w-[130px]">
                    <label className="text-[10px] font-black tracking-wider text-slate-500 uppercase">Batch Size</label>
                    <select 
                      value={detectionPageSize} 
                      onChange={e => {
                        const newSize = parseInt(e.target.value, 10);
                        setDetectionPageSize(newSize);
                        if (pamSelectedSite !== 'Select Site') {
                          handleLoadDetections(0, newSize);
                        }
                      }}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-700 shadow-sm"
                    >
                      <option value={100}>100 rows</option>
                      <option value={500}>500 rows</option>
                      <option value={1000}>1,000 rows</option>
                      <option value={2500}>2,500 rows</option>
                      <option value={5000}>5,000 rows</option>
                      <option value={10000}>10,000 rows</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 w-full sm:w-auto mt-auto pt-[2px]">
                    <button
                      onClick={() => handleLoadDetections(0)}
                      disabled={pamSelectedSite === 'Select Site' || isDetectionsLoading}
                      className="px-6 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black shadow-md disabled:opacity-50 transition-colors flex items-center gap-2"
                    >
                      {isDetectionsLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                      <span>{isDetectionsLoading ? 'Loading...' : 'Load Data'}</span>
                    </button>
                  </div>

                  {currentRole === 'Admin' && pamSelectedProject !== 'Select Project' && (
                    <div className="flex flex-col gap-1.5 w-full sm:w-auto mt-auto pt-[2px]">
                      <button
                        type="button"
                        onClick={() => handleOpenDeleteAllModal()}
                        disabled={isDetectionsLoading || isDeletingAll}
                        className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 font-black shadow-sm disabled:opacity-40 transition-colors flex items-center gap-1.5 cursor-pointer text-xs"
                        title={pamSelectedSite === 'ALL_SITES' || pamSelectedSite === 'Select Site' || !pamSelectedSite ? 'Move all detections for this entire project to the Recycle Bin' : `Move all detections for site "${scopedSites.find(s => s.id === pamSelectedSite)?.name || pamSelectedSite}" across all recorders to the Recycle Bin`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{pamSelectedSite === 'ALL_SITES' || pamSelectedSite === 'Select Site' || !pamSelectedSite ? 'Delete All Project Detections' : 'Delete All Site Detections'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {currentRole === 'Admin' && selectedDetectionIds.size > 0 && (
                  <div className="flex items-center gap-3 p-3 bg-red-50 border border-red-100 rounded-xl animate-fade-in">
                    <span className="text-xs font-bold text-red-700">{selectedDetectionIds.size} rows selected</span>
                    <button
                      onClick={handleBulkDelete}
                      className="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm ml-auto transition-colors"
                    >
                      Delete Selected
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto min-h-[300px]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[9px] font-black tracking-widest text-slate-400 uppercase border-b border-slate-100">
                    {currentRole === 'Admin' && (
                      <th className="py-3 px-4 w-10">
                        <input 
                          type="checkbox"
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          checked={filteredPamDetections.length > 0 && selectedDetectionIds.size === filteredPamDetections.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedDetectionIds(new Set(filteredPamDetections.map(d => d.id)));
                            } else {
                              setSelectedDetectionIds(new Set());
                            }
                          }}
                        />
                      </th>
                    )}
                    <th className="py-3 px-4">ID</th>
                    <th 
                      className="py-3 px-4 cursor-pointer hover:text-indigo-600 select-none transition" 
                      onClick={() => {
                        if (pamSortColumn === 'date') setPamSortDesc(!pamSortDesc);
                        else { setPamSortColumn('date'); setPamSortDesc(true); }
                      }}
                    >
                      Date & Time {pamSortColumn === 'date' ? (pamSortDesc ? '↓' : '↑') : ''}
                    </th>
                    <th className="py-3 px-4">Project & Site</th>
                    <th 
                      className="py-3 px-4 cursor-pointer hover:text-indigo-600 select-none transition"
                      onClick={() => {
                        if (pamSortColumn === 'species') setPamSortDesc(!pamSortDesc);
                        else { setPamSortColumn('species'); setPamSortDesc(false); }
                      }}
                    >
                      Species {pamSortColumn === 'species' ? (pamSortDesc ? '↓' : '↑') : ''}
                    </th>
                    <th 
                      className="py-3 px-4 text-center cursor-pointer hover:text-indigo-600 select-none transition"
                      onClick={() => {
                        if (pamSortColumn === 'confidence') setPamSortDesc(!pamSortDesc);
                        else { setPamSortColumn('confidence'); setPamSortDesc(true); }
                      }}
                    >
                      Confidence {pamSortColumn === 'confidence' ? (pamSortDesc ? '↓' : '↑') : ''}
                    </th>
                    {currentRole === 'Admin' && (
                      <th className="py-3 px-4 text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                  {filteredPamDetections.length === 0 ? (
                    <tr>
                      <td colSpan={currentRole === 'Admin' ? 7 : 5} className="py-12 text-center text-slate-400">
                        {isDetectionsLoading 
                          ? 'Fetching detections from database...' 
                          : pamSelectedSite === 'Select Site' 
                            ? 'Please select a Project and Site, then click "Load Data".' 
                            : 'No detections found for the selected filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredPamDetections.map(det => (
                      <tr key={det.id} className={`hover:bg-slate-50 transition ${selectedDetectionIds.has(det.id) ? 'bg-indigo-50/50' : ''}`}>
                        {currentRole === 'Admin' && (
                          <td className="py-2.5 px-4">
                            <input 
                              type="checkbox"
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                              checked={selectedDetectionIds.has(det.id)}
                              onChange={(e) => {
                                const newSet = new Set(selectedDetectionIds);
                                if (e.target.checked) newSet.add(det.id);
                                else newSet.delete(det.id);
                                setSelectedDetectionIds(newSet);
                              }}
                            />
                          </td>
                        )}
                        <td className="py-2.5 px-4 font-mono text-[10px]">{det.id}</td>
                        <td className="py-2.5 px-4 font-mono text-[10px]">
                          <div>{det.date}</div>
                          <div>{det.time}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{det.project_name || 'N/A'}</div>
                          <div className="text-[10px] text-slate-400">{det.site_name} {det.recorder_id || det.recorder_name ? `(${det.recorder_id || det.recorder_name})` : ''}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{det.common_name}</div>
                          <div className="text-[10px] text-slate-400 italic">{det.scientific_name}</div>
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            (det.confidence ?? det.threshold ?? 0) > 0.8 ? 'bg-emerald-100 text-emerald-700' :
                            (det.confidence ?? det.threshold ?? 0) > 0.5 ? 'bg-amber-100 text-amber-700' :
                            'bg-rose-100 text-rose-700'
                          }`}>
                            {((det.confidence ?? det.threshold ?? 0) * 100).toFixed(1)}%
                          </span>
                        </td>
                        {currentRole === 'Admin' && (
                          <td className="py-2.5 px-4 text-right">
                            <button
                              onClick={() => handleDeletePamDetection(det.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                              title="Delete Row"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {pamDetectionsList.length > 0 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-slate-100 text-xs">
                <div className="text-slate-500 font-medium">
                  Showing <span className="font-bold text-slate-800">{detectionPage * detectionPageSize + 1}</span> to{' '}
                  <span className="font-bold text-slate-800">{detectionPage * detectionPageSize + filteredPamDetections.length}</span> records
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleLoadDetections(detectionPage - 1)}
                    disabled={detectionPage === 0 || isDetectionsLoading}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center gap-1 shadow-2xs"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Previous</span>
                  </button>

                  <div className="px-3 py-1.5 rounded-lg bg-indigo-50 border border-indigo-100 font-mono font-bold text-indigo-700">
                    Page {detectionPage + 1}
                  </div>

                  <button
                    onClick={() => handleLoadDetections(detectionPage + 1)}
                    disabled={!hasMoreDetections || isDetectionsLoading}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center gap-1 shadow-2xs"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete All Detections Modal */}
      {currentRole === 'Admin' && isDeleteAllModalOpen && (() => {
        const isProjectWide = !siteToDeleteDetections && (pamSelectedSite === 'ALL_SITES' || !pamSelectedSite || pamSelectedSite === 'Select Site');
        const activeSiteName = isProjectWide 
          ? 'Entire Project (All Sites)' 
          : (siteToDeleteDetections 
              ? siteToDeleteDetections.name 
              : (scopedSites.find(s => s.id === pamSelectedSite)?.name || pamSelectedSite));
        const activeProjName = siteToDeleteDetections
          ? (projectsList.find(p => p.id === siteToDeleteDetections.projectId)?.title || siteToDeleteDetections.projectId)
          : (scopedProjects.find(p => p.id === pamSelectedProject)?.title || pamSelectedProject);

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-xs">
              
              {/* Modal Header */}
              <div className="p-6 bg-gradient-to-r from-rose-950 via-slate-900 to-rose-900 text-white relative shrink-0">
                <button
                  type="button"
                  onClick={() => !isDeletingAll && setIsDeleteAllModalOpen(false)}
                  disabled={isDeletingAll}
                  className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-2 mb-1">
                  <div className="p-1.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    <Trash2 className="w-4 h-4" />
                  </div>
                  <h2 className="text-sm font-black tracking-tight text-white uppercase">
                    {isProjectWide ? 'Move Project Detections to Recycle Bin' : 'Move Site Detections to Recycle Bin'}
                  </h2>
                </div>
                <p className="text-[11px] text-rose-200/80 font-medium">
                  {isProjectWide 
                    ? `Move all detections across all sites and recorders in "${activeProjName}" to the Recycle Bin.` 
                    : `Move all detections for site "${activeSiteName}" across all recorders to the Recycle Bin.`}
                </p>
              </div>

              {/* Modal Body */}
              <div className="p-6 space-y-4 overflow-y-auto flex-1">
                
                {/* Target Scope Card */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Target Deletion Scope</div>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 block font-bold">PROJECT</span>
                      <span className="font-extrabold text-slate-800">{activeProjName}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block font-bold">SITE / SCOPE</span>
                      <span className={`font-extrabold ${isProjectWide ? 'text-rose-700 bg-rose-50 px-2.5 py-0.5 rounded-full border border-rose-200' : 'text-slate-800'}`}>
                        {activeSiteName}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Recycle Bin Safe Retention Banner */}
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-amber-900">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-[11px] leading-relaxed">
                    <strong className="font-bold">30-Day Safe Retention:</strong> Records are moved to the <strong>Recycle Bin</strong> where they can be restored at any time within 30 days. After 30 days or if manually emptied from the Recycle Bin, all server data and audio references are permanently wiped with zero waste storage.
                  </div>
                </div>

                {/* Confirmation Checkbox */}
                <label className="flex items-center gap-2.5 p-3 rounded-xl cursor-pointer select-none border border-slate-200 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={deleteAllConfirmed}
                    onChange={(e) => setDeleteAllConfirmed(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                  />
                  <span className="font-bold text-slate-800 text-xs">
                    {isProjectWide 
                      ? `I confirm that I want to move all detections in project "${activeProjName}" to the Recycle Bin.` 
                      : `I confirm that I want to move all detections for site "${activeSiteName}" to the Recycle Bin.`}
                  </span>
                </label>
              </div>

              {/* Modal Footer */}
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsDeleteAllModalOpen(false)}
                  disabled={isDeletingAll}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleExecuteDeleteAllDetections}
                  disabled={!deleteAllConfirmed || isDeletingAll}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs shadow-md shadow-rose-600/20 disabled:opacity-40 transition flex items-center gap-2"
                >
                  {isDeletingAll ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Moving to Recycle Bin...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isProjectWide ? 'Yes, Move All Project Detections to Bin' : 'Yes, Move Site Detections to Bin'}</span>
                    </>
                  )}
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* Inspect Shapefile Modal */}
      {inspectingShapefile && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white rounded-2xl shadow-xl overflow-hidden border border-slate-200 flex flex-col max-h-[85vh]">
            {/* Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-800">
                    <Layers className="w-4 h-4" />
                  </span>
                  <h3 className="font-black text-slate-900 text-sm">
                    {inspectingShapefile.name || inspectingShapefile.targetId || inspectingShapefile.id}
                  </h3>
                </div>
                <p className="text-[11px] text-slate-500 font-mono">
                  targetId: {inspectingShapefile.targetId || inspectingShapefile.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectingShapefile(null);
                  setInspectGeoJson(null);
                }}
                className="p-1.5 rounded-xl hover:bg-slate-200 text-slate-400 hover:text-slate-700 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Metadata Info Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-sans">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Associated Project</span>
                  <span className="font-extrabold text-slate-800 truncate block mt-0.5">
                    {getShapefileProject(inspectingShapefile)?.title || inspectingShapefile.projectId || 'Unassigned'}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Scope</span>
                  <span className="font-extrabold text-slate-800 block mt-0.5">
                    {inspectingShapefile.targetType === 'project' ? 'Project Landscape' : 'Site Boundary'}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Habitat / Tag</span>
                  <span className="font-mono font-extrabold text-slate-800 block mt-0.5">
                    {inspectingShapefile.habitat || 'common'}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Centroid Coordinates</span>
                  <span className="font-mono text-[11px] font-bold text-slate-800 block mt-0.5">
                    {Array.isArray(inspectingShapefile.centroid) && inspectingShapefile.centroid.length === 2
                      ? `${Number(inspectingShapefile.centroid[0]).toFixed(4)}°, ${Number(inspectingShapefile.centroid[1]).toFixed(4)}°`
                      : 'N/A'}
                  </span>
                </div>
              </div>

              {/* GeoJSON Preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-700 block">GeoJSON Structure Preview</span>
                  {inspectGeoJson && (
                    <span className="font-mono text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      Type: {inspectGeoJson.type} • {inspectGeoJson.features ? `${inspectGeoJson.features.length} Features` : 'Geometry'}
                    </span>
                  )}
                </div>

                {isInspectLoading ? (
                  <div className="p-8 rounded-xl bg-slate-900 text-slate-400 flex flex-col items-center justify-center space-y-2">
                    <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
                    <span className="text-xs font-mono">Fetching GeoJSON payload from observatory storage...</span>
                  </div>
                ) : inspectGeoJson ? (
                  <pre className="p-4 rounded-xl bg-slate-950 text-emerald-400 font-mono text-[10px] leading-relaxed max-h-64 overflow-auto border border-slate-800 select-all">
                    {(() => {
                      const str = JSON.stringify(inspectGeoJson, null, 2);
                      return str.length > 30000
                        ? str.slice(0, 30000) + '\n\n... [Preview truncated for fast rendering — click "Download GeoJSON" for complete file]'
                        : str;
                    })()}
                  </pre>
                ) : (
                  <div className="p-6 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-slate-400">
                    No GeoJSON data loaded.
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
              <div>
                {currentRole === 'Admin' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteShapefile(inspectingShapefile)}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white font-extrabold flex items-center gap-1.5 transition border border-rose-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Shapefile</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadGeoJson(inspectingShapefile, inspectGeoJson)}
                  disabled={!inspectGeoJson}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold flex items-center gap-1.5 shadow-xs transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download GeoJSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInspectingShapefile(null);
                    setInspectGeoJson(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold transition"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* In-App Delete Shapefile Confirmation Modal */}
      {shapefileToDelete && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl shadow-xl overflow-hidden border border-slate-200 flex flex-col animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-rose-50/60">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-xl bg-rose-100 text-rose-700">
                  <Trash2 className="w-4 h-4" />
                </span>
                <h3 className="font-black text-slate-900 text-sm">Delete Shapefile Overlay</h3>
              </div>
              <button
                type="button"
                onClick={() => setShapefileToDelete(null)}
                disabled={isDeletingShapefile}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs font-sans">
              <p className="text-slate-600 leading-relaxed">
                Are you sure you want to permanently delete the shapefile overlay for{' '}
                <strong className="text-slate-900 font-extrabold">{shapefileToDelete.name || shapefileToDelete.targetId || shapefileToDelete.id}</strong>?
              </p>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 font-mono text-[11px]">
                <div><span className="text-slate-400">Target ID:</span> <strong className="text-slate-800">{shapefileToDelete.targetId || shapefileToDelete.id}</strong></div>
                <div><span className="text-slate-400">Scope:</span> <span className="text-slate-800">{shapefileToDelete.targetType === 'project' ? 'Project Landscape' : 'Site Boundary'}</span></div>
                <div><span className="text-slate-400">Project:</span> <span className="text-slate-800">{getShapefileProject(shapefileToDelete)?.title || 'Unassigned'}</span></div>
              </div>

              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100 flex items-start gap-2 text-rose-800 text-[11px] leading-relaxed">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>This action cannot be undone. The GeoJSON boundary will be permanently purged from observatory storage and deregistered from map layers.</span>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShapefileToDelete(null)}
                disabled={isDeletingShapefile}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeDeleteShapefile}
                disabled={isDeletingShapefile}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs shadow-md shadow-rose-600/20 flex items-center gap-2 disabled:opacity-50"
              >
                {isDeletingShapefile ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting Shapefile...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Permanently Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* TAB: Notifications & Audit */}
      {activeTab === 'notifications' && (
        <div className="space-y-6">
          <div className="p-6 md:p-8 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-6 text-xs font-sans">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Bell className="w-5 h-5 text-indigo-600" /> Notifications &amp; System Audit Log
                </h3>
                <p className="text-slate-500 font-medium text-xs mt-0.5">
                  Review deletion requests from project managers, approved removals, and complete audit history.
                </p>
              </div>
              <button
                type="button"
                onClick={loadNotifications}
                disabled={isNotificationsLoading}
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold flex items-center gap-1.5 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isNotificationsLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Log</span>
              </button>
            </div>

            {/* Pending Requests Section */}
            <div className="space-y-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500" />
                <span>Pending Approvals ({notificationsList.filter(n => n.status === 'pending').length})</span>
              </h4>

              {notificationsList.filter(n => n.status === 'pending').length === 0 ? (
                <div className="p-6 rounded-2xl bg-emerald-50/60 border border-emerald-200/80 text-emerald-800 flex items-center gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div>
                    <span className="font-extrabold block">No pending delete requests</span>
                    <span className="text-[11px] text-emerald-700">All manager deletion requests have been processed.</span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  {notificationsList.filter(n => n.status === 'pending').map((notif: any) => (
                    <div key={notif.id} className="p-5 rounded-2xl bg-amber-50/70 border border-amber-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-md font-mono font-black text-[10px] uppercase ${
                            notif.entity_type === 'project' ? 'bg-purple-100 text-purple-900 border border-purple-300' : 'bg-blue-100 text-blue-900 border border-blue-300'
                          }`}>
                            {notif.entity_type}
                          </span>
                          <span className="font-black text-slate-900 text-sm">{notif.title}</span>
                          <span className="text-[11px] text-slate-500 font-mono">
                            {new Date(notif.created_at).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-slate-700 text-xs">
                          <strong>Requested By:</strong> {notif.requested_by_name || 'Project Manager'} &bull; <strong>Project:</strong> {notif.project_id || 'N/A'}
                        </div>
                        {notif.message && (
                          <div className="text-slate-600 text-[11px] bg-white/80 p-2 rounded-lg border border-amber-200/60">
                            <strong>Reason:</strong> {notif.message}
                          </div>
                        )}
                      </div>

                      {currentRole === 'Admin' ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleResolveNotification(notif.id, true)}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs flex items-center gap-1.5 transition"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve Deletion</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResolveNotification(notif.id, false)}
                            className="px-4 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-extrabold text-xs transition"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-amber-800 font-bold text-xs bg-amber-100 px-3 py-1 rounded-lg">
                          Awaiting Administrator Approval
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Audit History Log */}
            <div className="space-y-3 pt-6 border-t border-slate-100">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-500" />
                <span>Audit Trail &amp; Activity Log</span>
              </h4>

              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 text-[11px] font-black uppercase border-b border-slate-200">
                      <th className="p-3">Timestamp</th>
                      <th className="p-3">Event Type</th>
                      <th className="p-3">Title / Target</th>
                      <th className="p-3">Project</th>
                      <th className="p-3">Initiated By</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {notificationsList.filter(n => n.status !== 'pending').length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-400 font-sans">
                          No audit activity recorded yet.
                        </td>
                      </tr>
                    ) : (
                      notificationsList.filter(n => n.status !== 'pending').map((notif: any) => (
                        <tr key={notif.id} className="hover:bg-slate-50/70 transition">
                          <td className="p-3 text-slate-500">{new Date(notif.created_at).toLocaleString()}</td>
                          <td className="p-3 font-bold text-slate-800">{notif.kind}</td>
                          <td className="p-3 text-slate-900 font-sans font-bold">{notif.title}</td>
                          <td className="p-3 text-slate-600 font-sans">{notif.project_id || '-'}</td>
                          <td className="p-3 text-slate-700 font-sans">{notif.requested_by_name || '-'}</td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                              notif.status === 'approved' ? 'bg-emerald-100 text-emerald-800' :
                              notif.status === 'rejected' ? 'bg-rose-100 text-rose-800' :
                              'bg-slate-100 text-slate-700'
                            }`}>
                              {notif.status}
                            </span>
                          </td>
                          <td className="p-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleDismissNotification(notif.id)}
                              className="text-slate-400 hover:text-rose-600 font-sans font-bold text-[11px] hover:underline"
                              title="Dismiss from UI view (retains in database audit log)"
                            >
                              Dismiss
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: Recycle Bin (Admin Only) */}
      {activeTab === 'recycle_bin' && currentRole === 'Admin' && (
        <div className="space-y-6">
          <div className="p-6 md:p-8 rounded-[24px] bg-white border border-slate-200 shadow-sm space-y-6 text-xs font-sans">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Trash2 className="w-5 h-5 text-rose-600" /> Recycle Bin (30-Day Safe Retention)
                </h3>
                <p className="text-slate-500 font-medium text-xs mt-0.5">
                  Deleted projects, sites, and detections are securely held in the database trash schema for 30 days before permanent automated deletion.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePurgeExpired}
                  disabled={isRecycleBinLoading}
                  className="px-3.5 py-1.5 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold flex items-center gap-1.5 transition text-xs"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Purge Expired</span>
                </button>
                <button
                  type="button"
                  onClick={loadRecycleBin}
                  disabled={isRecycleBinLoading}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold flex items-center gap-1.5 transition text-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRecycleBinLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Bin</span>
                </button>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-300/40 text-amber-900 text-xs flex items-center gap-3">
              <Clock className="w-5 h-5 text-amber-600 shrink-0" />
              <div>
                <span className="font-extrabold block">Automatic 30-Day Purge Policy</span>
                <span className="text-[11px] text-amber-800">
                  Items in the recycle bin can be restored at any time within 30 days of deletion. When restored, all detections and original metadata are seamlessly reinstated.
                </span>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 text-[11px] font-black uppercase border-b border-slate-200">
                    <th className="p-3">Entity Type</th>
                    <th className="p-3">Title / Target</th>
                    <th className="p-3">Project</th>
                    <th className="p-3">Records / Rows</th>
                    <th className="p-3">Deleted By</th>
                    <th className="p-3">Deleted At</th>
                    <th className="p-3">Retention Window</th>
                    <th className="p-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                  {recycleBinList.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400 font-sans">
                        Recycle Bin is empty. No deleted items currently held in retention.
                      </td>
                    </tr>
                  ) : (
                    recycleBinList.map((item: any) => (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition">
                        <td className="p-3 font-bold">
                          <span className={`px-2.5 py-0.5 rounded-full font-mono font-black text-[10px] uppercase ${
                            item.payload?.is_shapefile ? 'bg-amber-100 text-amber-900 border border-amber-200' :
                            item.entity_type === 'project' ? 'bg-purple-100 text-purple-900 border border-purple-200' :
                            item.entity_type === 'site' ? 'bg-blue-100 text-blue-900 border border-blue-200' :
                            'bg-slate-100 text-slate-900 border border-slate-200'
                          }`}>
                            {item.payload?.is_shapefile ? 'SHAPEFILE' : item.entity_type}
                          </span>
                        </td>
                        <td className="p-3 font-sans font-bold text-slate-900">{item.title || item.entity_id}</td>
                        <td className="p-3 font-sans text-slate-700">{item.project_id || '-'}</td>
                        <td className="p-3 text-slate-600">{item.row_count || 0}</td>
                        <td className="p-3 font-sans text-slate-700">{item.deleted_by_name || '-'}</td>
                        <td className="p-3 text-slate-500">{new Date(item.deleted_at).toLocaleString()}</td>
                        <td className="p-3">
                          <span className={`px-2.5 py-0.5 rounded-full font-mono font-bold text-[10px] ${
                            item.days_left <= 5 ? 'bg-rose-100 text-rose-800 border border-rose-300' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}>
                            {item.days_left} {item.days_left === 1 ? 'day' : 'days'} left
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleRestoreBinItem(item.id)}
                              disabled={restoringBinId === item.id || purgingBinId === item.id}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-sans font-bold text-xs flex items-center gap-1.5 transition shadow-xs"
                              title="Restore item and reinstate data"
                            >
                              <RotateCcw className={`w-3.5 h-3.5 ${restoringBinId === item.id ? 'animate-spin' : ''}`} />
                              <span>{restoringBinId === item.id ? 'Restoring...' : 'Restore'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePermanentDelete(item.id, item.title || item.entity_id)}
                              disabled={restoringBinId === item.id || purgingBinId === item.id}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-sans font-bold text-xs flex items-center gap-1 transition shadow-xs"
                              title="Permanently delete from database and storage"
                            >
                              <Trash2 className={`w-3.5 h-3.5 ${purgingBinId === item.id ? 'animate-spin' : ''}`} />
                              <span>{purgingBinId === item.id ? 'Purging...' : 'Purge'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
