import { NextRequest, NextResponse } from 'next/server';
import { authGuard, canUserManageProject } from '@/lib/authGuard';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

// POST: Batch ingest detections into project partition
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const {
      action,
      table,
      records,
      project_id,
      projectId,
      skip_rollup = false,
      rollup_from,
      rollup_to
    } = body;

    if (action !== 'refresh_rollup' && (!Array.isArray(records) || records.length === 0)) {
      return NextResponse.json({ error: 'Records must be a non-empty array' }, { status: 400 });
    }

    // Determine target project ID
    const sample = Array.isArray(records) && records.length > 0 ? records[0] : {};
    let targetProj =
      project_id ||
      projectId ||
      sample.project_id ||
      sample.projectId ||
      sample.project_name ||
      (table === 'resto_detections' || table === 'lantana_detections' ? 'tst_lantana' : table === 'pam_detections' ? 'nilgiri' : table === 'live_detections' ? 'Test_custom' : '');

    // Fallback if targetProj is a project title rather than ID (only when it wasn't explicitly passed as project_id)
    if (!project_id && !projectId) {
      if (targetProj && targetProj.toLowerCase().includes('lantana')) {
        targetProj = 'tst_lantana';
      } else if (targetProj && (targetProj.toLowerCase().includes('nilgiri') || targetProj.toLowerCase().includes('climate'))) {
        targetProj = 'nilgiri';
      }
    }

    if (!targetProj) {
      return NextResponse.json({ error: 'Could not determine project ID for ingestion' }, { status: 400 });
    }

    // Verify permissions for non-admin
    if (user.role !== 'Admin' && !canUserManageProject(user, targetProj)) {
      return NextResponse.json({ error: 'Unauthorized to insert detections into this project' }, { status: 403 });
    }

    if (action === 'refresh_rollup') {
      const { data: allProjSites } = await supabaseAdmin
        .from('sites')
        .select('id')
        .eq('project_id', targetProj);
      const sitePks = (allProjSites || []).map((s: any) => Number(s.id)).filter((n: number) => !isNaN(n));
      if (sitePks.length > 0) {
        await supabaseAdmin.rpc('refresh_rollup', {
          p_project: targetProj,
          p_from: rollup_from || '2024-01-01',
          p_to: rollup_to || '2030-12-31',
          p_sites: sitePks
        });
      }
      return NextResponse.json({ success: true, rollup_synced: sitePks.length > 0 });
    }

    // Fetch sites for this project to accurately map (site_name + recorder_id) to the exact unique_site_id
    const { data: projectSites } = await supabaseAdmin
      .from('sites')
      .select('id, name, site_id, recorder_id, unique_site_id')
      .eq('project_id', targetProj);

    const siteLookup = new Map<string, string>();
    (projectSites || []).forEach((s: any) => {
      const sName = (s.name || s.site_id || '').toLowerCase().trim();
      const rId = (s.recorder_id || '').toLowerCase().trim();
      if (sName && rId) {
        siteLookup.set(`${sName}:::${rId}`, s.unique_site_id);
      }
      if (s.unique_site_id) {
        siteLookup.set(s.unique_site_id.toLowerCase().trim(), s.unique_site_id);
      }
    });

    // Map rows into standardized ingestion format for PostgreSQL ingest_detections()
    const affectedSitePkSet = new Set<number>();
    const datesSet = new Set<string>();

    const siteIdToPk = new Map<string, number>();
    (projectSites || []).forEach((s: any) => {
      const pk = Number(s.id);
      if (!isNaN(pk)) {
        if (s.unique_site_id) siteIdToPk.set(s.unique_site_id.toLowerCase().trim(), pk);
        if (s.name) siteIdToPk.set(s.name.toLowerCase().trim(), pk);
        if (s.site_id) siteIdToPk.set(s.site_id.toLowerCase().trim(), pk);
      }
    });

    const mappedRows = records.map((r: any) => {
      const siteKey = (r.site_name || r.site_id || r.station_id || r.site || r.unique_site_id || '').toLowerCase().trim();
      const recKey = (r.recorder_id || r.recorder_name || r.recorder || '').toLowerCase().trim();
      const resolvedUniqueSiteId = siteLookup.get(`${siteKey}:::${recKey}`) || 
                                   siteLookup.get(siteKey) || 
                                   r.unique_site_id || 
                                   r.site_id || 
                                   r.site_name || 
                                   null;

      if (resolvedUniqueSiteId) {
        const pk = siteIdToPk.get(resolvedUniqueSiteId.toLowerCase().trim());
        if (pk) affectedSitePkSet.add(pk);
      }

      const rawDate = r.date || (r.timestamp ? String(r.timestamp).substring(0, 10) : null);
      if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        datesSet.add(rawDate);
      }

      return {
        unique_site_id: resolvedUniqueSiteId,
        recorder_id: r.recorder_id || r.recorder_name || r.recorder || null,
        scientific_name: r.scientific_name || r.species_name || null,
        common_name: r.common_name || null,
        timestamp: r.timestamp || r.detected_at || (r.date && r.time ? `${r.date} ${r.time}` : null),
        date: r.date || null,
        time: r.time || null,
        confidence: r.confidence !== undefined ? Number(r.confidence) : (r.threshold !== undefined ? Number(r.threshold) : null),
        file_name: r.file_name || r.filename || null,
        start_offset_s: r.start_offset_s !== undefined ? Number(r.start_offset_s) : (r.start_time !== undefined ? Number(r.start_time) : null),
        end_offset_s: r.end_offset_s !== undefined ? Number(r.end_offset_s) : (r.end_time !== undefined ? Number(r.end_time) : null),
        duration: r.duration !== undefined ? Number(r.duration) : null,
        audio_path: r.audio_path || null,
        audio_url: r.audio_url || null
      };
    });

    // Call atomic ingest_detections RPC on PostgreSQL
    const { data, error } = await supabaseAdmin.rpc('ingest_detections', {
      p_project: targetProj,
      p_rows: mappedRows
    });

    if (error) {
      console.error('[detections/POST] RPC error:', error);
      throw error;
    }

    // Automatically trigger rollup recalculation unless caller defers it to the final batch chunk
    const sortedDates = Array.from(datesSet).sort();
    const minDate = rollup_from || sortedDates[0] || '2024-01-01';
    const maxDate = rollup_to || sortedDates[sortedDates.length - 1] || '2030-12-31';

    let affectedSitePks = Array.from(affectedSitePkSet);
    let rollupSynced = false;

    if (!skip_rollup) {
      if (affectedSitePks.length === 0 || (data?.sites_created ?? 0) > 0) {
        const { data: refreshedSites } = await supabaseAdmin
          .from('sites')
          .select('id')
          .eq('project_id', targetProj);
        affectedSitePks = (refreshedSites || []).map((s: any) => Number(s.id)).filter((n: number) => !isNaN(n));
      }

      if (affectedSitePks.length > 0) {
        try {
          await supabaseAdmin.rpc('refresh_rollup', {
            p_project: targetProj,
            p_from: minDate,
            p_to: maxDate,
            p_sites: affectedSitePks
          });
          rollupSynced = true;
        } catch (rollupErr) {
          console.warn('[detections/POST] Non-blocking rollup sync error:', rollupErr);
        }
      }
    }

    return NextResponse.json({
      success: true,
      inserted: data?.inserted ?? records.length,
      received: data?.received ?? records.length,
      sites_created: data?.sites_created ?? 0,
      species_created: data?.species_created ?? 0,
      rollup_synced: rollupSynced,
      details: data
    });
  } catch (error: any) {
    console.error('[detections/POST] Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to ingest detections' }, { status: 400 });
  }
}

// DELETE: Delete detections (moves to recycle bin with 30-day retention and logs notification)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager', 'Site Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(req.url);
    const tableParam = url.searchParams.get('table');
    const id = url.searchParams.get('id'); // single detection id

    let body: any = null;
    const bodyText = await req.text();
    if (bodyText) {
      try {
        body = JSON.parse(bodyText);
      } catch (e) {
        // body not json
      }
    }

    // Determine target project
    let targetProject =
      body?.projectId ||
      body?.project_id ||
      body?.deleteByProject?.projectId ||
      body?.deleteAllForProject?.projectId ||
      body?.deleteAllForSite?.projectId ||
      (tableParam === 'resto_detections' || tableParam === 'lantana_detections' ? 'tst_lantana' : tableParam === 'pam_detections' ? 'nilgiri' : tableParam === 'live_detections' ? 'Test_custom' : null);

    const explicitProjId = body?.projectId || body?.project_id || body?.deleteByProject?.projectId || body?.deleteAllForProject?.projectId || body?.deleteAllForSite?.projectId;
    if (!explicitProjId) {
      if (targetProject && targetProject.toLowerCase().includes('lantana')) targetProject = 'tst_lantana';
      if (targetProject && targetProject.toLowerCase().includes('nilgiri')) targetProject = 'nilgiri';
    }

    // If no project specified but ids provided, try to find the project from public.projects
    if (!targetProject) {
      // Default to tst_lantana or nilgiri if not resolvable
      targetProject = 'tst_lantana';
    }

    // Permission check for non-admin
    if (user.role !== 'Admin' && !canUserManageProject(user, targetProject)) {
      return NextResponse.json({ error: 'Unauthorized to delete detections for this project' }, { status: 403 });
    }

    const userName = user.name || user.full_name || 'Authorized User';
    const reason = body?.reason || 'Deleted from observatory console';

    // 1. Single ID deletion
    if (id) {
      const { data, error } = await supabaseAdmin.rpc('delete_detections', {
        p_project: targetProject,
        p_user: user.id,
        p_user_name: userName,
        p_reason: `Single detection deleted (${id})`,
        p_ids: [parseInt(id, 10)]
      });
      if (error) throw error;
      return NextResponse.json({ success: true, bin_id: data?.bin_id, deleted: data?.deleted });
    }

    // 2. Batch array of IDs
    if (body?.ids && Array.isArray(body.ids) && body.ids.length > 0) {
      const numericIds = body.ids.map((i: any) => parseInt(i, 10)).filter((n: number) => !isNaN(n));
      const { data, error } = await supabaseAdmin.rpc('delete_detections', {
        p_project: targetProject,
        p_user: user.id,
        p_user_name: userName,
        p_reason: `Batch deleted ${numericIds.length} detections`,
        p_ids: numericIds
      });
      if (error) throw error;
      return NextResponse.json({ success: true, bin_id: data?.bin_id, deleted: data?.deleted });
    }

    // 3. Delete by site or recorder
    if (body?.deleteAllForSite || body?.siteId || body?.siteName || body?.recorderId || body?.deleteAllForRecorder) {
      const delSite = body?.deleteAllForSite || {};
      const rawSiteName = delSite.siteName || body?.siteName || '';
      const rawSiteId = delSite.siteId || body?.siteId || '';
      const rawRecorderId = delSite.recorderId || body?.recorderId || body?.deleteAllForRecorder?.recorderId || '';

      const isAllSites = rawSiteName === 'ALL_SITES' || rawSiteId === 'ALL_SITES' || (!rawSiteName && !rawSiteId);
      const hasRecorderFilter = Boolean(rawRecorderId && rawRecorderId !== 'All' && rawRecorderId !== 'ALL_RECORDERS');

      // If "ALL_SITES" and NO recorder filter -> delete all project detections
      if (isAllSites && !hasRecorderFilter) {
        if (user.role === 'Site Manager') {
          return NextResponse.json({ error: 'Site Managers cannot delete all project detections' }, { status: 403 });
        }
        const { data, error } = await supabaseAdmin.rpc('delete_detections', {
          p_project: targetProject,
          p_user: user.id,
          p_user_name: userName,
          p_reason: `All detections deleted for project ${targetProject}`
        });
        if (error) throw error;

        // Clean up pre-aggregated rollup bins for this project
        await supabaseAdmin
          .from('detection_hourly_rollup')
          .delete()
          .eq('project_id', targetProject);

        return NextResponse.json({ success: true, bin_id: data?.bin_id, deleted: data?.deleted });
      }

      // Determine canonical site name (e.g. ATR_01, STR_01, 27TH_MILE)
      let canonicalSite = rawSiteName;
      if (!canonicalSite || canonicalSite === 'ALL_SITES') {
        canonicalSite = rawSiteId !== 'ALL_SITES' ? rawSiteId : '';
      }
      // If it looks like a unique_site_id (e.g. tst_lantana_ATR_01_LC_01), extract site name
      if (canonicalSite && canonicalSite.startsWith(`${targetProject}_`)) {
        const withoutProj = canonicalSite.replace(`${targetProject}_`, '');
        const segs = withoutProj.split('_');
        if (segs.length >= 2) canonicalSite = `${segs[0]}_${segs[1]}`;
      }

      // Query public.sites table to resolve all matching primary keys
      let sQuery = supabaseAdmin
        .from('sites')
        .select('id, unique_site_id, site_id, name, recorder_id')
        .eq('project_id', targetProject);

      if (hasRecorderFilter) {
        sQuery = sQuery.eq('recorder_id', rawRecorderId);
      }

      if (!isAllSites && canonicalSite) {
        const clean = canonicalSite.replace(/["']/g, '');
        sQuery = sQuery.or(`name.eq."${clean}",site_id.eq."${clean}",unique_site_id.eq."${clean}",unique_site_id.ilike."%_${clean}_%",unique_site_id.ilike."%_${clean}"`);
      }

      const { data: sRows } = await sQuery;
      let sitePks: number[] = [];
      if (sRows && sRows.length > 0) {
        sitePks = sRows.map((s: any) => Number(s.id)).filter(n => !isNaN(n));
      }

      // Fallback: If sitePks is empty but rawSiteId is numeric
      if (sitePks.length === 0 && !isNaN(Number(rawSiteId)) && Number(rawSiteId) > 0) {
        sitePks = [Number(rawSiteId)];
      }

      // Safety check: If a specific recorder or site was targeted, but 0 sites matched in DB
      if (!isAllSites && sitePks.length === 0) {
        return NextResponse.json({
          error: `No matching station found in registry for site "${canonicalSite || rawSiteId}" with recorder "${rawRecorderId || 'All'}" in project "${targetProject}".`
        }, { status: 404 });
      }

      const reasonDesc = hasRecorderFilter
        ? `Detections deleted for recorder ${rawRecorderId} at ${canonicalSite || 'all sites'}`
        : `All detections deleted for site ${canonicalSite || 'all'}`;

      const { data, error } = await supabaseAdmin.rpc('delete_detections', {
        p_project: targetProject,
        p_user: user.id,
        p_user_name: userName,
        p_reason: reasonDesc,
        p_site_pks: sitePks.length > 0 ? sitePks : null
      });

      if (error) throw error;

      // Clean up pre-aggregated rollup bins for the affected sites
      if (sitePks.length > 0) {
        await supabaseAdmin
          .from('detection_hourly_rollup')
          .delete()
          .in('site_pk', sitePks);
      }

      return NextResponse.json({
        success: true,
        bin_id: data?.bin_id,
        deleted: data?.deleted,
        site_pks: sitePks
      });
    }

    // 4. Delete entire project detections
    if (body?.deleteAllForProject || body?.deleteByProject) {
      if (user.role === 'Site Manager') {
        return NextResponse.json({ error: 'Site Managers cannot delete all project detections' }, { status: 403 });
      }

      const { data, error } = await supabaseAdmin.rpc('delete_detections', {
        p_project: targetProject,
        p_user: user.id,
        p_user_name: userName,
        p_reason: `All detections deleted for project ${targetProject}`
      });
      if (error) throw error;

      // Clean up pre-aggregated rollup bins for this project
      await supabaseAdmin
        .from('detection_hourly_rollup')
        .delete()
        .eq('project_id', targetProject);

      return NextResponse.json({ success: true, bin_id: data?.bin_id, deleted: data?.deleted });
    }

    return NextResponse.json({ error: 'Missing detection deletion criteria' }, { status: 400 });
  } catch (error: any) {
    console.error('[detections/DELETE] Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to delete detections' }, { status: 400 });
  }
}
