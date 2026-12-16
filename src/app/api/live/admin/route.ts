import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { authGuard, escapePostgrestValue, canUserManageProject } from '@/lib/authGuard';
import { normalizeProjectId } from '@/lib/projectId';

export const dynamic = 'force-dynamic';

// Helper to safely extract storage bucket and path from full URLs or relative paths
function extractStoragePath(rawUrl?: string | null): { bucket: 'clips' | 'bird-audio'; path: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let pathOnly = trimmed;
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const u = new URL(trimmed);
      pathOnly = decodeURIComponent(u.pathname);
    } else {
      pathOnly = decodeURIComponent(trimmed.split('?')[0]);
    }
  } catch {
    pathOnly = trimmed.split('?')[0];
  }

  pathOnly = pathOnly.replace(/^\/+/, '');

  if (pathOnly.includes('clips/')) {
    const rel = pathOnly.split('clips/').slice(1).join('clips/');
    if (rel) return { bucket: 'clips', path: rel };
  } else if (pathOnly.includes('bird-audio/')) {
    const rel = pathOnly.split('bird-audio/').slice(1).join('bird-audio/');
    if (rel) return { bucket: 'bird-audio', path: rel };
  } else if (pathOnly.endsWith('.wav') || pathOnly.endsWith('.mp3') || pathOnly.endsWith('.flac') || pathOnly.endsWith('.ogg')) {
    return { bucket: 'clips', path: pathOnly };
  }

  return null;
}

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const limitParam = parseInt(url.searchParams.get('limit') || '1000', 10);
    const detsLimit = isNaN(limitParam) ? 1000 : Math.min(Math.max(limitParam, 50), 5000);

    // Check optional authentication to determine if private Live projects can be returned
    const { user } = await authGuard(req);

    const [
      { data: projs, error: projsErr },
      { data: recorders, error: recErr },
      { data: teleData, error: teleErr },
      { data: modelsData, error: modelsErr },
      { data: nodeModelsData, error: nmErr },
      { data: liveDets, error: detsErr }
    ] = await Promise.all([
      supabaseAdmin.from('projects').select('*').eq('project_type', 'Live').order('created_at', { ascending: false }),
      supabaseAdmin.from('recorders_registry').select('*').eq('project_type', 'Live').order('created_at', { ascending: false }),
      supabaseAdmin.from('recorder_telemetry').select('*').order('recorded_at', { ascending: false }).limit(100),
      supabaseAdmin.from('models').select('*').order('created_at', { ascending: false }),
      supabaseAdmin.from('node_models').select('*, models(*)'),
      supabaseAdmin.from('live_detections').select('*').order('timestamp', { ascending: false }).limit(detsLimit)
    ]);

    // Auto-create a 'Live' project in `projects` if a Pi registered a new `project_name` in `recorders_registry`
    const allProjs = [...(projs || [])];
    const existingProjKeys = new Set(
      allProjs.flatMap((p: any) => [
        String(p.id || '').toLowerCase().trim(),
        String(p.name || '').toLowerCase().trim()
      ])
    );

    for (const rec of (recorders || [])) {
      const pName = String(rec.project_name || '').trim();
      if (pName && !existingProjKeys.has(pName.toLowerCase())) {
        existingProjKeys.add(pName.toLowerCase());
        const newProj = {
          id: normalizeProjectId(pName) || `live_${Date.now()}`,
          name: pName,
          description: `Autonomous Live Edge Bioacoustic Array (${rec.site_name || 'Field Observatory'})`,
          organization: 'IISER Tirupati Bird Lab',
          project_type: 'Live',
          stations_count: 1
        };
        allProjs.unshift(newProj);
        try {
          await supabaseAdmin.from('projects').upsert(newProj, { onConflict: 'id' });
        } catch {}
      }
    }

    // Normalize public_visible and strip any internal <!--PRIVATE--> marker from description
    const normalizedProjs = allProjs.map((p: any) => {
      const rawDesc = String(p.description || '');
      const isPrivate = p.public_visible === false || rawDesc.startsWith('<!--PRIVATE-->');
      return {
        ...p,
        description: rawDesc.replace(/^<!--PRIVATE-->\s*/, ''),
        public_visible: !isPrivate
      };
    });

    // Filter out private Live projects unless the caller is Admin or an assigned manager
    const visibleProjects = normalizedProjs.filter((p: any) => {
      if (p.public_visible !== false) return true;
      return Boolean(user) && (canUserManageProject(user, p.id) || canUserManageProject(user, p.name));
    });

    const visibleProjNames = new Set(visibleProjects.map((p: any) => String(p.name || '').toLowerCase().trim()));
    const visibleProjIds = new Set(visibleProjects.map((p: any) => String(p.id || '').toLowerCase().trim()));
    const hasPrivateFilteredOut = allProjs.length > visibleProjects.length;

    const visibleRecorders = hasPrivateFilteredOut
      ? (recorders || []).filter((r: any) => {
          const rp = String(r.project_name || r.project_id || '').toLowerCase().trim();
          return visibleProjNames.has(rp) || visibleProjIds.has(rp);
        })
      : (recorders || []);

    const visibleDetections = hasPrivateFilteredOut
      ? (liveDets || []).filter((d: any) => {
          const dp = String(d.project_name || '').toLowerCase().trim();
          return visibleProjNames.has(dp) || visibleProjIds.has(dp);
        })
      : (liveDets || []);

    return NextResponse.json({
      success: true,
      projects: visibleProjects,
      recorders: visibleRecorders,
      telemetry: hasPrivateFilteredOut && visibleProjects.length === 0 ? [] : (teleData || []),
      models: modelsData || [],
      nodeModels: nodeModelsData || [],
      detections: visibleDetections
    });
  } catch (error: any) {
    console.error('API /api/live/admin GET error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager', 'Site Manager']);
  if (authError || !user) {
    return NextResponse.json({ success: false, error: authError || 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { action } = body;

    // Non-Admin users must be explicitly assigned to the Live project to perform Live admin mutations
    if (user.role !== 'Admin') {
      const targetProj = body.projectId || body.projectName || 'test';
      if (!canUserManageProject(user, targetProj) && !canUserManageProject(user, 'test_custom')) {
        return NextResponse.json(
          { success: false, error: 'Unauthorized: You are not assigned to manage this Live Detector project.' },
          { status: 403 }
        );
      }
    }

    if (action === 'update_gps') {
      const { nodeId, lat, long } = body;
      const safeNodeId = escapePostgrestValue(String(nodeId || '').trim());
      const numLat = Number(lat);
      const numLong = Number(long);

      // Attempt update with standard lat & long columns first
      let res = await supabaseAdmin
        .from('recorders_registry')
        .update({
          lat: numLat,
          long: numLong
        })
        .or(`recorder_id.eq."${safeNodeId}",id.eq."${safeNodeId}"`)
        .select();

      // If lat/long column is missing in schema, fallback to latitude & longitude
      if (res.error && (res.error.message.includes('lat') || res.error.message.includes('long'))) {
        res = await supabaseAdmin
          .from('recorders_registry')
          .update({
            latitude: numLat,
            longitude: numLong
          })
          .or(`recorder_id.eq."${safeNodeId}",id.eq."${safeNodeId}"`)
          .select();
      }

      // Also sync latitude & longitude columns if they exist in schema
      if (!res.error) {
        try {
          await supabaseAdmin
            .from('recorders_registry')
            .update({
              latitude: numLat,
              longitude: numLong
            })
            .or(`recorder_id.eq."${safeNodeId}",id.eq."${safeNodeId}"`);
        } catch {}
      }

      if (res.error) throw res.error;
      return NextResponse.json({ success: true, data: res.data });
    }

    if (action === 'toggle_node_model') {
      const { nodeId, modelId, enabled, threshold } = body;
      const payload: any = {
        node_id: nodeId,
        model_id: modelId,
        enabled,
        updated_at: new Date().toISOString()
      };
      if (threshold !== undefined) {
        payload.threshold = threshold;
      }

      const { data, error } = await supabaseAdmin
        .from('node_models')
        .upsert(payload, { onConflict: 'node_id,model_id' })
        .select();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (action === 'create_model') {
      const { modelData } = body;
      const { data, error } = await supabaseAdmin
        .from('models')
        .insert(modelData)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (action === 'delete_node') {
      const { nodeId } = body;
      const { error } = await supabaseAdmin
        .from('recorders_registry')
        .delete()
        .eq('recorder_id', nodeId);

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === 'verify_detection') {
      const { id, status } = body;
      const { data, error } = await supabaseAdmin
        .from('live_detections')
        .update({
          verification_status: status,
          reviewed: true,
          verified: status === 'YES'
        })
        .eq('id', id)
        .select();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (action === 'delete_detection') {
      const { id } = body;
      if (!id) return NextResponse.json({ success: false, error: 'id required' }, { status: 400 });
      
      // Attempt to clean associated audio file if present
      try {
        const { data: rec } = await supabaseAdmin
          .from('live_detections')
          .select('audio_url')
          .eq('id', id)
          .maybeSingle();
        if (rec?.audio_url) {
          const sp = extractStoragePath(rec.audio_url);
          if (sp) {
            await supabaseAdmin.storage.from(sp.bucket).remove([sp.path]).catch(() => {});
          }
        }
      } catch (e) {
        // audio cleanup failure is non-fatal
      }

      const { error } = await supabaseAdmin
        .from('live_detections')
        .delete()
        .eq('id', id);

      if (error) throw error;
      return NextResponse.json({ success: true, deletedId: id });
    }

    if (action === 'delete_detections_bulk') {
      const { ids } = body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return NextResponse.json({ success: false, error: 'ids array required' }, { status: 400 });
      }

      // Attempt to clean associated audio files
      try {
        const { data: recs } = await supabaseAdmin
          .from('live_detections')
          .select('audio_url')
          .in('id', ids);
        const clipPaths: string[] = [];
        const birdAudioPaths: string[] = [];
        (recs || []).forEach(r => {
          const sp = extractStoragePath(r.audio_url);
          if (!sp) return;
          if (sp.bucket === 'clips') clipPaths.push(sp.path);
          else if (sp.bucket === 'bird-audio') birdAudioPaths.push(sp.path);
        });
        if (clipPaths.length > 0) await supabaseAdmin.storage.from('clips').remove(clipPaths).catch(() => {});
        if (birdAudioPaths.length > 0) await supabaseAdmin.storage.from('bird-audio').remove(birdAudioPaths).catch(() => {});
      } catch (e) {
        // non-fatal
      }

      const { error } = await supabaseAdmin
        .from('live_detections')
        .delete()
        .in('id', ids);

      if (error) throw error;
      return NextResponse.json({ success: true, count: ids.length });
    }

    if (action === 'purge_detections') {
      const { nodeId, statusFilter, projectId, projectName } = body;

      // Clean up audio files from storage before purging rows
      try {
        let selectQ = supabaseAdmin.from('live_detections').select('audio_url');

        if (nodeId && nodeId !== 'All' && nodeId !== 'ALL_SITES') {
          const rawNode = String(nodeId).trim();
          const cleanNode = rawNode.includes('::') ? rawNode.split('::').pop()! : rawNode;
          const safeRaw = escapePostgrestValue(rawNode);
          const safeClean = escapePostgrestValue(cleanNode);
          if (rawNode !== cleanNode) {
            selectQ = selectQ.or(`recorder_id.eq."${safeRaw}",station_id.eq."${safeRaw}",recorder_id.eq."${safeClean}",station_id.eq."${safeClean}"`);
          } else {
            selectQ = selectQ.or(`recorder_id.eq."${safeRaw}",station_id.eq."${safeRaw}"`);
          }
        }

        if (projectId && projectId !== 'All' && projectId !== 'ALL_PROJECTS') {
          let targetName = projectName;
          if (!targetName) {
            try {
              const safeProjId = escapePostgrestValue(projectId);
              const { data: projRecord } = await supabaseAdmin
                .from('projects')
                .select('name')
                .or(`id.eq."${safeProjId}",name.eq."${safeProjId}"`)
                .maybeSingle();
              targetName = projRecord?.name || projectId;
            } catch {
              targetName = projectId;
            }
          }
          selectQ = selectQ.ilike('project_name', targetName);
        } else if (projectName && projectName !== 'All') {
          selectQ = selectQ.ilike('project_name', projectName);
        }

        if (statusFilter && statusFilter !== 'all') {
          if (statusFilter === 'approved') {
            selectQ = selectQ.or('verification_status.eq.YES,verified.eq.true');
          } else if (statusFilter === 'rejected') {
            selectQ = selectQ.or('verification_status.eq.NO,verification_status.eq.rejected');
          } else if (statusFilter === 'pending') {
            selectQ = selectQ.is('verification_status', null);
          }
        }

        const { data: recsToClean } = await selectQ.limit(5000);
        if (recsToClean && recsToClean.length > 0) {
          const clipPaths: string[] = [];
          const birdAudioPaths: string[] = [];
          recsToClean.forEach(r => {
            const sp = extractStoragePath(r.audio_url);
            if (!sp) return;
            if (sp.bucket === 'clips') clipPaths.push(sp.path);
            else if (sp.bucket === 'bird-audio') birdAudioPaths.push(sp.path);
          });
          if (clipPaths.length > 0) await supabaseAdmin.storage.from('clips').remove(clipPaths).catch(() => {});
          if (birdAudioPaths.length > 0) await supabaseAdmin.storage.from('bird-audio').remove(birdAudioPaths).catch(() => {});
        }
      } catch (cleanErr) {
        console.warn('Non-fatal live audio cleanup warning:', cleanErr);
      }

      let q = supabaseAdmin.from('live_detections').delete();

      if (nodeId && nodeId !== 'All' && nodeId !== 'ALL_SITES') {
        const rawNode = String(nodeId).trim();
        const cleanNode = rawNode.includes('::') ? rawNode.split('::').pop()! : rawNode;
        const safeRaw = escapePostgrestValue(rawNode);
        const safeClean = escapePostgrestValue(cleanNode);
        if (rawNode !== cleanNode) {
          q = q.or(`recorder_id.eq."${safeRaw}",station_id.eq."${safeRaw}",recorder_id.eq."${safeClean}",station_id.eq."${safeClean}"`);
        } else {
          q = q.or(`recorder_id.eq."${safeRaw}",station_id.eq."${safeRaw}"`);
        }
      }

      // Note: live_detections only has project_name, NOT project_id.
      // Resolve project name from projects table if an ID was passed.
      if (projectId && projectId !== 'All' && projectId !== 'ALL_PROJECTS') {
        let targetName = projectName;
        if (!targetName) {
          try {
            const safeProjId = escapePostgrestValue(projectId);
            const { data: projRecord } = await supabaseAdmin
              .from('projects')
              .select('name')
              .or(`id.eq."${safeProjId}",name.eq."${safeProjId}"`)
              .maybeSingle();
            targetName = projRecord?.name || projectId;
          } catch {
            targetName = projectId;
          }
        }
        q = q.ilike('project_name', targetName);
      } else if (projectName && projectName !== 'All') {
        q = q.ilike('project_name', projectName);
      }

      if (statusFilter && statusFilter !== 'all') {
        if (statusFilter === 'approved') {
          q = q.or('verification_status.eq.YES,verified.eq.true');
        } else if (statusFilter === 'rejected') {
          q = q.or('verification_status.eq.NO,verification_status.eq.rejected');
        } else if (statusFilter === 'pending') {
          q = q.is('verification_status', null);
        }
      }

      // PostgREST requires at least one filter on DELETE to prevent accidental full-table wipes
      q = q.gt('id', 0);

      const { error, count } = await q;
      if (error) throw error;

      // Also clean up matching records from window_summaries so triage stays synchronized
      try {
        let wq = supabaseAdmin.from('window_summaries').delete();
        if (nodeId && nodeId !== 'All' && nodeId !== 'ALL_SITES') {
          const rawNode = String(nodeId).trim();
          const cleanNode = rawNode.includes('::') ? rawNode.split('::').pop()! : rawNode;
          const safeRaw = escapePostgrestValue(rawNode);
          const safeClean = escapePostgrestValue(cleanNode);
          wq = wq.or(`node_id.eq."${safeRaw}",node_id.eq."${safeClean}"`);
        } else {
          wq = wq.not('window_id', 'is', null);
        }
        await wq;
      } catch (wErr) {
        console.warn('Non-fatal window_summaries purge notice:', wErr);
      }

      return NextResponse.json({ success: true, count });
    }

    if (action === 'sync_now') {
      const { nodeId } = body;
      const { data, error } = await supabaseAdmin
        .from('recorders_registry')
        .update({
          last_ping: new Date().toISOString(),
          status: 'online'
        })
        .eq('recorder_id', nodeId)
        .select();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (error: any) {
    console.error('API /api/live/admin POST error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
