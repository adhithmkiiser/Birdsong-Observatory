import { NextRequest, NextResponse } from 'next/server';
import { authGuard, canUserManageProject, canUserManageSite } from '@/lib/authGuard';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const ALLOWED_TABLES = ['sites', 'live_sites', 'lantana_sites'];

// GET: List sites
export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const projectId = url.searchParams.get('projectId') || url.searchParams.get('project_id');
    let q = supabaseAdmin.from('sites').select('*').order('created_at', { ascending: false });
    if (projectId && projectId !== 'all') {
      q = q.eq('project_id', projectId);
    }
    const { data, error } = await q;
    if (error) throw error;
    return NextResponse.json({ sites: data || [] });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST: Upsert a new site into public.sites
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const { table, ...siteData } = body;

    const targetProj = siteData.project_id || siteData.projectId || (table === 'lantana_sites' ? 'tst_lantana' : '');

    // Check project permission for non-admins
    if (user.role !== 'Admin') {
      if (!targetProj || !canUserManageProject(user, targetProj)) {
        return NextResponse.json({ error: 'Unauthorized to add site to this project' }, { status: 403 });
      }
    }

    // Standardize site payload for public.sites schema
    const siteId = siteData.site_id || siteData.site_name || siteData.name;
    const recorderId = siteData.recorder_id || null;
    const uniqueSiteId = siteData.unique_site_id || 
      (siteData.id && typeof siteData.id === 'string' && siteData.id.includes('_') 
        ? siteData.id 
        : `${targetProj}_${siteId}${recorderId ? `_${recorderId}` : ''}`);

    const parseElevation = (val: any) => {
      if (val === undefined || val === null || val === '') return null;
      if (typeof val === 'number') return isNaN(val) ? null : val;
      const parsed = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
      return isNaN(parsed) ? null : parsed;
    };

    const sitePayload: any = {
      project_id: targetProj,
      site_id: siteId || uniqueSiteId,
      unique_site_id: uniqueSiteId,
      name: siteData.name || siteData.site_name || siteId,
      elevation: parseElevation(siteData.elevation),
      status: siteData.status || 'Active',
      habitat_type: siteData.habitat_type || siteData.habitat || (table === 'lantana_sites' ? (recorderId && recorderId.toUpperCase().startsWith('LC') ? 'LC' : recorderId && recorderId.toUpperCase().startsWith('CS') ? 'CS' : 'LI') : 'common'),
      recorder_id: recorderId,
      latitude: siteData.latitude !== undefined && siteData.latitude !== null ? Number(siteData.latitude) : (siteData.lat !== undefined && siteData.lat !== null ? Number(siteData.lat) : null),
      longitude: siteData.longitude !== undefined && siteData.longitude !== null ? Number(siteData.longitude) : (siteData.long !== undefined && siteData.long !== null ? Number(siteData.long) : (siteData.lng !== undefined && siteData.lng !== null ? Number(siteData.lng) : null)),
      has_shapefile: Boolean(siteData.has_shapefile || siteData.shapefile_url),
      shapefile_url: siteData.shapefile_url || null
    };

    // NOTE: We deliberately do NOT set sitePayload.id because public.sites.id is GENERATED ALWAYS AS IDENTITY!
    const { data, error } = await supabaseAdmin
      .from('sites')
      .upsert([sitePayload], { onConflict: 'unique_site_id' })
      .select()
      .single();

    if (error) throw error;
    return NextResponse.json(data);
  } catch (error: any) {
    console.error('[sites/POST] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// PUT: Update an existing site
export async function PUT(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager', 'Site Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const { table, id, ...updateData } = body;

    if (!id) {
      return NextResponse.json({ error: 'Site ID is required' }, { status: 400 });
    }

    // Look up site by ID (number) or unique_site_id (string)
    let query = supabaseAdmin.from('sites').select('*');
    if (!isNaN(Number(id))) {
      query = query.or(`id.eq.${Number(id)},unique_site_id.eq."${id}"`);
    } else {
      query = query.or(`unique_site_id.eq."${id}",unique_site_id.eq."tst_lantana_${id}"`);
    }
    const { data: existingSite } = await query.maybeSingle();

    const targetProjId = updateData.project_id || existingSite?.project_id || (table === 'lantana_sites' ? 'tst_lantana' : '');
    const targetSiteName = existingSite?.name || existingSite?.site_id || id;

    if (user.role === 'Project Manager' && !canUserManageProject(user, targetProjId)) {
      return NextResponse.json({ error: 'Unauthorized to edit this site' }, { status: 403 });
    }
    if (user.role === 'Site Manager' && !canUserManageSite(user, targetSiteName, targetProjId)) {
      return NextResponse.json({ error: 'Unauthorized to edit this site' }, { status: 403 });
    }

    // Standardize update payload for public.sites schema
    const parseElevation = (val: any) => {
      if (val === undefined || val === null || val === '') return null;
      if (typeof val === 'number') return isNaN(val) ? null : val;
      const parsed = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
      return isNaN(parsed) ? null : parsed;
    };

    const siteUpdatePayload: any = {};
    if (updateData.name !== undefined) siteUpdatePayload.name = updateData.name;
    if (updateData.site_name !== undefined) {
      siteUpdatePayload.name = updateData.site_name;
      siteUpdatePayload.site_id = updateData.site_name;
    }
    if (updateData.elevation !== undefined) siteUpdatePayload.elevation = parseElevation(updateData.elevation);
    if (updateData.recorder_id !== undefined) siteUpdatePayload.recorder_id = updateData.recorder_id;
    if (updateData.project_id !== undefined) siteUpdatePayload.project_id = updateData.project_id;
    if (updateData.status !== undefined) siteUpdatePayload.status = updateData.status;
    if (updateData.habitat_type !== undefined) siteUpdatePayload.habitat_type = updateData.habitat_type;
    if (updateData.latitude !== undefined && updateData.latitude !== null) siteUpdatePayload.latitude = Number(updateData.latitude);
    else if (updateData.lat !== undefined && updateData.lat !== null) siteUpdatePayload.latitude = Number(updateData.lat);
    if (updateData.longitude !== undefined && updateData.longitude !== null) siteUpdatePayload.longitude = Number(updateData.longitude);
    else if (updateData.long !== undefined && updateData.long !== null) siteUpdatePayload.longitude = Number(updateData.long);
    else if (updateData.lng !== undefined && updateData.lng !== null) siteUpdatePayload.longitude = Number(updateData.lng);
    if (updateData.has_shapefile !== undefined) siteUpdatePayload.has_shapefile = Boolean(updateData.has_shapefile);
    if (updateData.shapefile_url !== undefined) siteUpdatePayload.shapefile_url = updateData.shapefile_url;

    // Maintain unique_site_id convention <project_id>_<site_id>_<recorder_id> if name or recorder is changed
    const effectiveSiteName = siteUpdatePayload.name || siteUpdatePayload.site_id || existingSite?.name || existingSite?.site_id;
    const effectiveRecorderId = siteUpdatePayload.recorder_id !== undefined ? siteUpdatePayload.recorder_id : existingSite?.recorder_id;
    if (effectiveSiteName || effectiveRecorderId) {
      siteUpdatePayload.unique_site_id = `${targetProjId}_${effectiveSiteName}${effectiveRecorderId ? `_${effectiveRecorderId}` : ''}`;
    }

    if (existingSite) {
      const { data, error } = await supabaseAdmin
        .from('sites')
        .update(siteUpdatePayload)
        .eq('id', existingSite.id)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json(data);
    } else {
      const uniqueSiteId = typeof id === 'string' && id.includes('_') ? id : `${targetProjId}_${id}`;
      const newPayload = {
        project_id: targetProjId,
        site_id: updateData.site_name || updateData.name || id,
        unique_site_id: uniqueSiteId,
        name: updateData.name || updateData.site_name || id,
        ...siteUpdatePayload
      };
      delete newPayload.id;
      const { data, error } = await supabaseAdmin
        .from('sites')
        .upsert([newPayload], { onConflict: 'unique_site_id' })
        .select()
        .single();
      if (error) throw error;
      return NextResponse.json(data);
    }
  } catch (error: any) {
    console.error('[sites/PUT] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// DELETE: Delete a site (Soft-delete to recycle bin for Admin, or Request approval for Project Manager)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    const reasonParam = url.searchParams.get('reason');

    if (!id) {
      return NextResponse.json({ error: 'Site ID is required' }, { status: 400 });
    }

    // Find site in public.sites
    const { data: siteRecord, error: findError } = await supabaseAdmin
      .from('sites')
      .select('*')
      .or(`id.eq.${!isNaN(Number(id)) ? Number(id) : 0},unique_site_id.eq."${id}"`)
      .maybeSingle();

    if (findError || !siteRecord) {
      return NextResponse.json({ error: 'Site not found' }, { status: 404 });
    }

    // Check project permission for non-admins
    if (user.role === 'Project Manager' && !canUserManageProject(user, siteRecord.project_id)) {
      return NextResponse.json({ error: 'Unauthorized to delete site for this project' }, { status: 403 });
    }

    const userName = user.name || user.full_name || 'Authorized User';
    const siteTitle = siteRecord.name || siteRecord.unique_site_id || siteRecord.site_id;
    const reason = reasonParam || 'Deleted from observatory console';

    // If User is Project Manager -> Submit deletion request for Admin approval
    if (user.role !== 'Admin') {
      const { data: notifId, error: reqErr } = await supabaseAdmin.rpc('request_delete', {
        p_entity_type: 'site',
        p_entity_id: String(siteRecord.id),
        p_project: siteRecord.project_id,
        p_title: `Delete Site: ${siteTitle}`,
        p_user: user.id,
        p_user_name: userName,
        p_reason: reason
      });

      if (reqErr) throw reqErr;

      return NextResponse.json({
        success: true,
        pendingApproval: true,
        notificationId: notifId,
        message: `Deletion request for site "${siteTitle}" has been sent to the Admin for approval.`
      });
    }

    // If User is Admin -> Perform atomic soft delete to recycle bin
    const { data: binResult, error: delErr } = await supabaseAdmin.rpc('soft_delete_site', {
      p_site: siteRecord.id,
      p_user: user.id,
      p_user_name: userName,
      p_reason: reason
    });

    if (delErr) throw delErr;

    return NextResponse.json({
      success: true,
      pendingApproval: false,
      bin_id: binResult?.bin_id,
      message: `Site "${siteTitle}" and associated detections moved to Recycle Bin (retained for 30 days).`
    });
  } catch (error: any) {
    console.error('[sites/DELETE] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
