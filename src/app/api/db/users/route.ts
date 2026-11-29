import { NextRequest, NextResponse } from 'next/server';
import { authGuard } from '@/lib/authGuard';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { hashPassword } from '@/lib/passwordUtils';

function stripPasswordHash(u: any) {
  if (!u) return u;
  const { password_hash, ...safeUser } = u;
  return safeUser;
}

function normalizeUserPayload(input: any) {
  const output = { ...input };
  if (output.name && !output.full_name) {
    output.full_name = output.name;
    delete output.name;
  }
  if (output.assignedProjects !== undefined) {
    output.assigned_projects = output.assignedProjects;
    delete output.assignedProjects;
  }
  if (output.assignedSites !== undefined) {
    output.assigned_sites = output.assignedSites;
    delete output.assignedSites;
  }
  if (output.assignedProjectType !== undefined) {
    output.assigned_project_type = output.assignedProjectType;
    delete output.assignedProjectType;
  }
  if (output.projectScopePermissions !== undefined) {
    output.project_scope_permissions = output.projectScopePermissions;
    delete output.projectScopePermissions;
  }
  if (output.isOneTimePassword !== undefined) {
    output.is_one_time_password = output.isOneTimePassword;
    delete output.isOneTimePassword;
  }
  if (output.mustChangePassword !== undefined) {
    output.must_change_password = output.mustChangePassword;
    delete output.mustChangePassword;
  }
  return output;
}

// GET: List all registered users (Admin only) without exposing password_hash
export async function GET(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('*')
      .neq('email', 'system_settings@birdlab.in')
      .order('created_at', { ascending: true });

    if (error) throw error;
    return NextResponse.json({ users: (data || []).map(stripPasswordHash) });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// POST: Create a new user (Admin only)
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const payload = normalizeUserPayload(body);

    // Hash password if supplied
    if (payload.password) {
      payload.password_hash = hashPassword(payload.password);
      delete payload.password;
    } else if (payload.password_hash && !payload.password_hash.startsWith('scrypt:')) {
      payload.password_hash = hashPassword(payload.password_hash);
    }

    const { data, error } = await supabaseAdmin.from('users').insert([payload]).select().single();
    if (error) throw error;
    return NextResponse.json(stripPasswordHash(data));
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// PUT: Update an existing user
export async function PUT(req: NextRequest) {
  const { user, error: authError } = await authGuard(req); // Any logged in user
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const { id, ...rawUpdateData } = body;
    const updateData = normalizeUserPayload(rawUpdateData);

    // Non-admins can only edit their own user
    if (user.role !== 'Admin' && user.id !== id) {
      return NextResponse.json({ error: 'Unauthorized to edit this user' }, { status: 403 });
    }

    // Non-admins cannot change their role or assigned projects/sites/status
    if (user.role !== 'Admin') {
      delete updateData.role;
      delete updateData.assigned_projects;
      delete updateData.assigned_sites;
      delete updateData.project_scope_permissions;
      delete updateData.status;
    }

    // If changing password, hash it securely
    if (updateData.password) {
      updateData.password_hash = hashPassword(updateData.password);
      delete updateData.password;
    } else if (updateData.password_hash && !updateData.password_hash.startsWith('scrypt:')) {
      updateData.password_hash = hashPassword(updateData.password_hash);
    }

    const { data, error } = await supabaseAdmin.from('users').update(updateData).eq('id', id).select().single();
    if (error) throw error;
    return NextResponse.json(stripPasswordHash(data));
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// DELETE: Delete a user (Admin only)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');

    if (!id) return NextResponse.json({ error: 'User ID is required' }, { status: 400 });

    const { error } = await supabaseAdmin.from('users').delete().eq('id', id);
    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
