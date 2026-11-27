import { NextRequest, NextResponse } from 'next/server';
import { authGuard } from '@/lib/authGuard';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

// GET: Retrieve notifications for admin/manager console
export async function GET(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    let query = supabaseAdmin
      .from('admin_notifications')
      .select('*')
      .eq('hidden_in_ui', false)
      .order('created_at', { ascending: false })
      .limit(100);

    // If not Admin, only show notifications relevant to their user ID or their assigned projects
    if (user.role !== 'Admin') {
      const assignedProjs: string[] = [
        ...(Array.isArray(user.assigned_projects) ? user.assigned_projects : []),
        ...(Array.isArray(user.assignedProjects) ? user.assignedProjects : [])
      ];

      if (assignedProjs.length > 0) {
        query = query.or(`requested_by.eq."${user.id}",project_id.in.(${assignedProjs.map(p => `"${p}"`).join(',')})`);
      } else {
        query = query.eq('requested_by', user.id);
      }
    }

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ notifications: data || [] });
  } catch (error: any) {
    console.error('[notifications/GET] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// POST: Resolve pending deletion request (Approve or Reject - Admin only)
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const { id, approve } = body;

    if (!id || approve === undefined) {
      return NextResponse.json({ error: 'Notification ID and approve (boolean) are required' }, { status: 400 });
    }

    const userName = user.name || user.full_name || 'Admin';

    // Call atomic resolve_delete_request RPC
    const { data, error } = await supabaseAdmin.rpc('resolve_delete_request', {
      p_notification: Number(id),
      p_approve: Boolean(approve),
      p_admin: user.id,
      p_admin_name: userName
    });

    if (error) throw error;

    return NextResponse.json({
      success: true,
      approved: Boolean(approve),
      message: approve ? 'Request approved and item soft-deleted to Recycle Bin.' : 'Request has been rejected.',
      result: data
    });
  } catch (error: any) {
    console.error('[notifications/POST] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// DELETE: Hide notification from UI (retains in database for audit trail)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin', 'Project Manager']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Notification ID is required' }, { status: 400 });
    }

    // Set hidden_in_ui = true so it disappears from UI view while preserving the audit log
    const { error } = await supabaseAdmin
      .from('admin_notifications')
      .update({ hidden_in_ui: true })
      .eq('id', Number(id));

    if (error) throw error;

    return NextResponse.json({ success: true, message: 'Notification dismissed from UI view.' });
  } catch (error: any) {
    console.error('[notifications/DELETE] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
