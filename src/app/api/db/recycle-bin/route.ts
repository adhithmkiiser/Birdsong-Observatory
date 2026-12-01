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
      .select('id, entity_type, entity_id, project_id, title, trash_table, row_count, original_paths, trash_folder, linked_bin_id, deleted_by, deleted_by_name, reason, deleted_at, purge_at, status')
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

    // Handle shapefile restore
    if (item.payload?.is_shapefile) {
      const { is_shapefile, ...shapefileData } = item.payload;
      if (shapefileData && shapefileData.id && shapefileData.geojson) {
        await supabaseAdmin.from('shapefiles').upsert([shapefileData], { onConflict: 'id' });
        if (shapefileData.target_type === 'project' && shapefileData.project_id) {
          await supabaseAdmin.from('projects').update({ has_shapefile: true, shapefile_url: shapefileData.shapefile_url || null }).eq('id', shapefileData.project_id);
        } else if (shapefileData.target_type === 'site' && shapefileData.site_id) {
          await supabaseAdmin.from('sites').update({ has_shapefile: true, shapefile_url: shapefileData.shapefile_url || null }).or(`id.eq.${!isNaN(Number(shapefileData.site_id)) ? Number(shapefileData.site_id) : 0},unique_site_id.eq."${shapefileData.site_id}"`);
        }
      }
      await supabaseAdmin.from('recycle_bin').update({ status: 'restored', restored_by: user.id, restored_at: new Date().toISOString() }).eq('id', bin_id);
      return NextResponse.json({
        success: true,
        restored: true,
        entity_type: 'shapefile',
        message: `Successfully restored shapefile "${shapefileData.name || shapefileData.id}" from Recycle Bin.`
      });
    }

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

// DELETE: Permanently purge an item from the Recycle Bin (Admin only)
export async function DELETE(req: NextRequest) {
  const { user, error: authError } = await authGuard(req, ['Admin']);
  if (authError || !user) return NextResponse.json({ error: authError || 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(req.url);
    const binId = url.searchParams.get('id');
    const purgeAll = url.searchParams.get('purgeExpired') === 'true';

    if (purgeAll) {
      // Call public.purge_expired_bin() RPC
      const { data, error } = await supabaseAdmin.rpc('purge_expired_bin');
      if (error) throw error;
      return NextResponse.json({ success: true, purged: data, message: 'All expired retention items purged.' });
    }

    if (!binId) {
      return NextResponse.json({ error: 'Recycle bin item ID is required' }, { status: 400 });
    }

    // Fetch the bin item
    const { data: item, error: fetchErr } = await supabaseAdmin
      .from('recycle_bin')
      .select('*')
      .eq('id', binId)
      .maybeSingle();

    if (fetchErr || !item) {
      return NextResponse.json({ error: 'Item not found in Recycle Bin' }, { status: 404 });
    }

    // Clean up any original_paths or files in storage (clips, bird-audio, shapefiles)
    const pathsToRemove: string[] = Array.isArray(item.original_paths) ? [...item.original_paths] : [];
    if (item.payload && typeof item.payload === 'object') {
      const p = item.payload;
      if (p.file_path) pathsToRemove.push(p.file_path);
      if (p.storage_path) pathsToRemove.push(p.storage_path);
      if (p.audio_path) pathsToRemove.push(p.audio_path);
      if (p.audio_url) pathsToRemove.push(p.audio_url);
    }

    if (pathsToRemove.length > 0) {
      // Format clean relative paths
      const cleaned = pathsToRemove.map(raw => {
        const s = String(raw).replace(/^\/+/, '');
        return s.includes('/') ? s.split('/').pop()! : s;
      });
      await supabaseAdmin.storage.from('clips').remove(pathsToRemove).catch(() => {});
      await supabaseAdmin.storage.from('clips').remove(cleaned).catch(() => {});
      await supabaseAdmin.storage.from('bird-audio').remove(pathsToRemove).catch(() => {});
      await supabaseAdmin.storage.from('bird-audio').remove(cleaned).catch(() => {});
      await supabaseAdmin.storage.from('shapefiles').remove(pathsToRemove).catch(() => {});
    }

    // Drop physical trash table if created during partition soft delete
    if (item.trash_table) {
      try {
        const cleanTable = String(item.trash_table).replace(/[^a-zA-Z0-9_]/g, '');
        await supabaseAdmin.rpc('exec_sql', { sql: `DROP TABLE IF EXISTS trash."${cleanTable}";` });
      } catch (dropErr) {
        console.warn('Non-fatal trash table drop:', dropErr);
      }
    }

    // Mark as permanently purged and clean payload
    const { error: updateErr } = await supabaseAdmin
      .from('recycle_bin')
      .update({
        status: 'purged',
        purged_at: new Date().toISOString(),
        payload: {}
      })
      .eq('id', binId);

    if (updateErr) throw updateErr;

    return NextResponse.json({
      success: true,
      message: `Permanently deleted ${item.title || item.entity_id}. All storage and retained records purged.`
    });
  } catch (error: any) {
    console.error('[recycle-bin/DELETE] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
