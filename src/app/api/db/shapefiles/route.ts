import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { authGuard } from '@/lib/authGuard';

// GET: Fetch shapefiles list, all shapefiles with geojson, or single shapefile
export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    const loadAll = url.searchParams.get('all') === 'true';
    const projectId = url.searchParams.get('projectId')?.toLowerCase().trim();
    const siteId = url.searchParams.get('siteId')?.toLowerCase().trim();

    // 1. Single Shapefile requested
    if (id) {
      const { data, error } = await supabaseAdmin
        .from('shapefiles')
        .select('*')
        .eq('id', id.trim().replace(/[^a-zA-Z0-9_-]/g, '_'))
        .maybeSingle();

      if (error || !data) {
        return NextResponse.json({ error: 'Shapefile not found' }, { status: 404 });
      }

      return NextResponse.json({
        id: data.id,
        targetId: data.target_id,
        targetType: data.target_type,
        name: data.name,
        habitat: data.habitat,
        projectId: data.project_id,
        siteId: data.site_id,
        centroid: data.centroid,
        geojson: data.geojson,
        updated_at: data.updated_at
      });
    }

    // 2. Query shapefiles
    let query = supabaseAdmin.from('shapefiles').select(loadAll ? '*' : 'id, target_id, target_type, name, habitat, project_id, site_id, centroid, updated_at');

    if (projectId && projectId !== 'all' && projectId !== 'all_lantana') {
      query = query.or(`project_id.ilike."${projectId}",target_id.ilike."${projectId}",target_id.ilike."${projectId}_%"`);
    }

    if (siteId && siteId !== 'all') {
      query = query.or(`site_id.ilike."${siteId}",target_id.ilike."${siteId}"`);
    }

    const { data: rows, error } = await query.order('updated_at', { ascending: false });
    if (error) throw error;

    const items = (rows || []).map((r: any) => ({
      id: r.id,
      targetId: r.target_id,
      targetType: r.target_type,
      name: r.name,
      habitat: r.habitat,
      projectId: r.project_id,
      siteId: r.site_id,
      centroid: r.centroid,
      ...(loadAll && r.geojson ? { geojson: r.geojson } : {}),
      updated_at: r.updated_at
    }));

    return NextResponse.json({ items });
  } catch (error: any) {
    console.error('[shapefiles/GET] Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch shapefiles' }, { status: 500 });
  }
}

// POST: Save or update shapefile for site or project
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager', 'Site Manager']);
  if (authError || !user) {
    return NextResponse.json(
      { error: authError || 'Unauthorized: Only authorized managers and Admins can upload shapefiles.' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const { targetId, targetType, name, habitat, geojson, centroid, projectId, siteId } = body;

    if (!targetId || !geojson) {
      return NextResponse.json({ error: 'targetId and geojson are required' }, { status: 400 });
    }

    const sanitizedId = String(targetId).trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const assignedProj = projectId || (targetType === 'project' ? sanitizedId : null);
    const assignedSite = siteId || (targetType === 'site' ? sanitizedId : null);

    const payload = {
      id: sanitizedId,
      target_id: sanitizedId,
      target_type: targetType || 'project',
      name: name || sanitizedId,
      habitat: habitat || null,
      project_id: assignedProj,
      site_id: assignedSite,
      centroid: centroid || null,
      geojson: geojson,
      updated_at: new Date().toISOString()
    };

    const { data, error } = await supabaseAdmin
      .from('shapefiles')
      .upsert([payload], { onConflict: 'id' })
      .select()
      .single();

    if (error) {
      console.error('[shapefiles/POST] DB error:', error);
      throw error;
    }

    // Flag has_shapefile in projects or sites table
    try {
      if (targetType === 'project' && assignedProj) {
        await supabaseAdmin.from('projects').update({ has_shapefile: true }).eq('id', assignedProj);
      } else if (targetType === 'site' && assignedSite) {
        await supabaseAdmin.from('sites').update({ has_shapefile: true }).or(`id.eq.${!isNaN(Number(assignedSite)) ? Number(assignedSite) : 0},unique_site_id.eq."${assignedSite}"`);
      }
    } catch (flagErr) {
      console.warn('[shapefiles/POST] Warning updating has_shapefile flag:', flagErr);
    }

    const manifestItem = {
      id: sanitizedId,
      targetId: sanitizedId,
      targetType: payload.target_type,
      name: payload.name,
      habitat: payload.habitat,
      projectId: payload.project_id,
      siteId: payload.site_id,
      centroid: payload.centroid,
      updated_at: payload.updated_at
    };

    return NextResponse.json({
      success: true,
      id: sanitizedId,
      manifestItem
    });
  } catch (error: any) {
    console.error('[shapefiles/POST] Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to save shapefile' }, { status: 500 });
  }
}

// DELETE: Delete shapefile for site or project (Soft-delete to Recycle Bin)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) {
    return NextResponse.json(
      { error: authError || 'Unauthorized: Only Admins can delete shapefiles.' },
      { status: 403 }
    );
  }

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    const sanitizedId = id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const userName = user.name || user.full_name || 'Admin';

    // Perform soft-delete + unflag + recycle_bin archival atomically inside PostgreSQL (zero GeoJSON network transfer)
    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc('delete_shapefile', {
      p_id: sanitizedId,
      p_user: user.id || null,
      p_user_name: userName,
      p_reason: 'Deleted from observatory console'
    });

    if (rpcErr) throw rpcErr;

    if (!rpcRes || rpcRes.found === false) {
      return NextResponse.json({ error: 'Shapefile not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      id: sanitizedId,
      message: `Shapefile "${rpcRes.name || sanitizedId}" moved to Recycle Bin (30-day retention).`
    });
  } catch (error: any) {
    console.error('[shapefiles/DELETE] Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to delete shapefile' }, { status: 500 });
  }
}
