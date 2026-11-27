import { NextRequest, NextResponse } from 'next/server';
import { authGuard } from '@/lib/authGuard';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

// GET: Retrieve all active items in the Recycle Bin (Admin only)
export async function GET(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const { data, error } = await supabaseAdmin
      .from('recycle_bin')
      .select('*')
      .eq('status', 'in_bin')
      .order('deleted_at', { ascending: false });

    if (error) throw error;

    // Attach days remaining until permanent deletion
    const items = (data || []).map((item: any) => {
      const purgeDate = new Date(item.purge_at).getTime();
      const now = Date.now();
      const daysLeft = Math.max(0, Math.ceil((purgeDate - now) / (1000 * 60 * 60 * 24)));
      return {
        ...item,
        days_left: daysLeft
      };
    });

    return NextResponse.json({ items });
  } catch (error: any) {
    console.error('[recycle-bin/GET] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

// POST: Restore an item from the Recycle Bin (Admin only)
export async function POST(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const { bin_id } = body;

    if (!bin_id) {
      return NextResponse.json({ error: 'Recycle bin item ID is required' }, { status: 400 });
    }

    // Fetch the bin item to know its type
    const { data: item, error: fetchErr } = await supabaseAdmin
      .from('recycle_bin')
      .select('*')
      .eq('id', bin_id)
      .eq('status', 'in_bin')
      .single();

    if (fetchErr || !item) {
      return NextResponse.json({ error: 'Item not found in Recycle Bin or already restored' }, { status: 404 });
    }

    const userName = user.name || user.full_name || 'Admin';
    let rpcName = '';

    if (item.entity_type === 'project') {
      rpcName = 'restore_project';
    } else if (item.entity_type === 'site') {
      rpcName = 'restore_site';
    } else if (item.entity_type === 'detections') {
      rpcName = 'restore_detections';
    } else {
      return NextResponse.json({ error: `Unsupported entity type: ${item.entity_type}` }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin.rpc(rpcName, {
      p_bin: bin_id,
      p_user: user.id,
      p_user_name: userName
    });

    if (error) throw error;

    return NextResponse.json({
      success: true,
      restored: true,
      entity_type: item.entity_type,
      message: `Successfully restored ${item.title || item.entity_type} from Recycle Bin.`,
      result: data
    });
  } catch (error: any) {
    console.error('[recycle-bin/POST] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
