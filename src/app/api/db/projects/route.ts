import { NextRequest, NextResponse } from 'next/server';
import { authGuard, canUserManageProject } from '@/lib/authGuard';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { normalizeProjectId } from '@/lib/projectId';

// GET: List projects
export async function GET(req: NextRequest) {
  try {
    const { data, error } = await supabaseAdmin
      .from('projects')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({ projects: data || [] });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST: Create a new project (Admin only)
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const id = normalizeProjectId(String(body.id || ''));
    if (!id) {
      return NextResponse.json(
        { error: 'Valid project ID is required (letters, numbers, and underscores only).' },
        { status: 400 }
      );
    }

    const isPublic = body.public_visible !== undefined ? Boolean(body.public_visible) : (body.publicVisible !== undefined ? Boolean(body.publicVisible) : true);
    const projectType = body.project_type || body.projectType || 'PAM'; // 'PAM' | 'Lantana' | 'Live'
    const projectCategory = body.project_category || body.projectCategory || (projectType === 'Lantana' ? 'restoration' : 'long-term observatory');
    const defaultConf = body.default_confidence !== undefined ? Number(body.default_confidence) : (body.defaultConfidence !== undefined ? Number(body.defaultConfidence) : (projectType === 'Lantana' ? 0.7 : 0.5));

    const projectPayload: any = {
      id,
      name: body.name || body.title || id,
      project_type: projectType,
      project_category: projectCategory,
      description: body.description || null,
      organization: body.organization || 'IISER Tirupati Bird Lab',
      manager_ids: Array.isArray(body.manager_ids) ? body.manager_ids : (body.manager_id ? [body.manager_id] : []),
      manager_id: body.manager_id || null,
      manager_name: body.manager_name || null,
      image_url: body.image_url || body.imageUrl || null,
      public_visible: isPublic,
      has_shapefile: Boolean(body.has_shapefile || body.hasShapefile || body.shapefile_url || body.shapefileUrl),
      shapefile_url: body.shapefile_url || body.shapefileUrl || null,
      default_confidence: defaultConf,
      status: body.status || 'active',
      created_by: user.id
    };

    const { data, error } = await supabaseAdmin
      .from('projects')
      .insert([projectPayload])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: `A project with ID "${id}" already exists. Please use a unique Project ID.` },
          { status: 409 }
        );
      }
      throw error;
    }

    return NextResponse.json(data);
  } catch (error: any) {
    console.error('[projects/POST] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// PUT: Update an existing project
export async function PUT(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const { id, ...updateData } = body;
    if (!id) return NextResponse.json({ error: 'Project ID is required' }, { status: 400 });

    // Non-admins can only edit projects they are assigned to
    if (user.role !== 'Admin' && !canUserManageProject(user, id)) {
      return NextResponse.json({ error: 'Unauthorized to edit this project' }, { status: 403 });
    }

    const payload: any = {};
    if (updateData.name || updateData.title) payload.name = updateData.name || updateData.title;
    if (updateData.project_type || updateData.projectType) payload.project_type = updateData.project_type || updateData.projectType;
    if (updateData.project_category || updateData.projectCategory) payload.project_category = updateData.project_category || updateData.projectCategory;
    if (updateData.description !== undefined) payload.description = updateData.description;
    if (updateData.organization !== undefined) payload.organization = updateData.organization;
    if (updateData.manager_id !== undefined) payload.manager_id = updateData.manager_id;
    if (updateData.manager_name !== undefined) payload.manager_name = updateData.manager_name;
    if (updateData.manager_ids !== undefined) payload.manager_ids = updateData.manager_ids;
    if (updateData.image_url !== undefined || updateData.imageUrl !== undefined) payload.image_url = updateData.image_url ?? updateData.imageUrl;
    if (updateData.public_visible !== undefined || updateData.publicVisible !== undefined) payload.public_visible = updateData.public_visible ?? updateData.publicVisible;
    if (updateData.has_shapefile !== undefined || updateData.hasShapefile !== undefined) payload.has_shapefile = updateData.has_shapefile ?? updateData.hasShapefile;
    if (updateData.shapefile_url !== undefined || updateData.shapefileUrl !== undefined) payload.shapefile_url = updateData.shapefile_url ?? updateData.shapefileUrl;
    if (updateData.default_confidence !== undefined || updateData.defaultConfidence !== undefined) payload.default_confidence = updateData.default_confidence ?? updateData.defaultConfidence;
    if (updateData.status !== undefined) payload.status = updateData.status;

    const { data, error } = await supabaseAdmin
      .from('projects')
      .update(payload)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) throw error;
    return NextResponse.json(data);
  } catch (error: any) {
    console.error('[projects/PUT] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// DELETE: Delete a project (Soft-delete to recycle bin for Admin, Request approval for Project Manager)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    const reasonParam = url.searchParams.get('reason');

    if (!id) return NextResponse.json({ error: 'Project ID is required' }, { status: 400 });

    const { data: project } = await supabaseAdmin.from('projects').select('*').eq('id', id).maybeSingle();
    if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });

    if (user.role === 'Project Manager' && !canUserManageProject(user, id)) {
      return NextResponse.json({ error: 'Unauthorized to delete this project' }, { status: 403 });
    }

    const userName = user.name || user.full_name || 'Authorized User';
    const projectTitle = project.title || project.name || id;
    const reason = reasonParam || 'Deleted from observatory console';

    // If User is Project Manager -> Submit deletion request for Admin approval
    if (user.role !== 'Admin') {
      const { data: notifId, error: reqErr } = await supabaseAdmin.rpc('request_delete', {
        p_entity_type: 'project',
        p_entity_id: id,
        p_project: id,
        p_title: `Delete Project: ${projectTitle}`,
        p_user: user.id,
        p_user_name: userName,
        p_reason: reason
      });

      if (reqErr) throw reqErr;

      return NextResponse.json({
        success: true,
        pendingApproval: true,
        notificationId: notifId,
        message: `Deletion request for project "${projectTitle}" has been submitted for Admin approval.`
      });
    }

    // If User is Admin -> Execute soft delete to recycle bin (30-day retention)
    const { data: binResult, error: delErr } = await supabaseAdmin.rpc('soft_delete_project', {
      p_id: id,
      p_user: user.id,
      p_user_name: userName,
      p_reason: reason
    });

    if (delErr) throw delErr;

    return NextResponse.json({
      success: true,
      pendingApproval: false,
      bin_id: binResult?.bin_id,
      message: `Project "${projectTitle}" moved to Recycle Bin (retained for 30 days).`
    });
  } catch (error: any) {
    console.error('[projects/DELETE] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
