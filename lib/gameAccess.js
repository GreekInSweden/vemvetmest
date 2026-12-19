import { createClient } from '@supabase/supabase-js';

// Server-side åtkomstkontroll för spel. Samma regler som spelsidan
// (app/play/[slug]) använder i webbläsaren, men här kan de inte kringgås.
//
// Regler:
//  - Barnpaket-spel: kräver ett konto med aktivt barnpaket (eller admin/semi-admin).
//  - Gratis för alla (featured): kräver ingenting.
//  - Gratis med konto (member_exclusive): kräver att man är inloggad.
//  - Alla andra spel: medlemsbiblioteket - kräver betalt medlemskap
//    (paid_until i dag eller senare), eller admin/semi-admin.
function todayStockholm() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Stockholm' }));
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

async function getUserId(request) {
  const token = (request.headers.get('authorization') || '').replace('Bearer ', '');
  if (!token) return null;
  const supabaseAuth = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${token}` } } }
  );
  const { data: { user }, error } = await supabaseAuth.auth.getUser();
  if (error || !user) return null;
  return user.id;
}

// Returnerar { ok: true, listRow } eller { ok: false, status, error }.
export async function checkListAccess(request, supabaseAdmin, listId, extraColumns = '') {
  const columns = ['id', 'featured', 'member_exclusive', 'child_package']
    .concat(extraColumns ? extraColumns.split(',').map(s => s.trim()) : [])
    .join(', ');
  const { data: listRow } = await supabaseAdmin
    .from('game_lists')
    .select(columns)
    .eq('id', listId)
    .single();
  if (!listRow) return { ok: false, status: 404, error: 'Listan hittades inte.' };

  const isFreeForAll = !!listRow.featured && !listRow.member_exclusive && !listRow.child_package;
  if (isFreeForAll) return { ok: true, listRow };

  const uid = await getUserId(request);
  if (!uid) return { ok: false, status: 401, error: 'Du behöver logga in för att spela det här spelet.' };

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('is_admin, is_semi_admin, paid_until, child_package_id')
    .eq('id', uid)
    .single();
  if (profile?.is_admin || profile?.is_semi_admin) return { ok: true, listRow };

  const today = todayStockholm();

  if (listRow.child_package) {
    if (profile?.child_package_id) {
      const { data: pkg } = await supabaseAdmin
        .from('child_packages').select('paid_until').eq('id', profile.child_package_id).single();
      if (pkg?.paid_until && pkg.paid_until >= today) return { ok: true, listRow };
    }
    return { ok: false, status: 403, error: 'Det här spelet ingår i Barnpaketet.' };
  }

  if (listRow.featured || listRow.member_exclusive) return { ok: true, listRow }; // inloggad räcker

  if (profile?.paid_until && profile.paid_until >= today) return { ok: true, listRow };
  return { ok: false, status: 403, error: 'Det här spelet kräver ett medlemskap.' };
}
