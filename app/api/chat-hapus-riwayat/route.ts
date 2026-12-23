import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authenticateStaff } from '@/lib/apiAuth';
import { META_CHANNELS, MetaChannel, NOMOR_LABELS, Nomor } from '@/lib/types';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// POST { kanal: 'wa' | 'ig' | 'fb', nomor?: '7484' | '1052' (wajib untuk wa), kontak, dryRun?, konfirmasi?, konfirmasiKontak? }
// Khusus Super Admin. Menghapus SEMUA riwayat satu kontak (chat_logs, bot_decision_log, phonebook) supaya bot
// menganggapnya pelanggan baru. Tiket (escalations, aduan_tickets) TIDAK dihapus. dryRun hanya menghitung.
export async function POST(req: NextRequest) {
  const caller = await authenticateStaff(req);
  if (caller instanceof NextResponse) return caller;
  if (caller.role !== 'admin') return NextResponse.json({ error: 'Hanya Super Admin yang boleh menghapus riwayat kontak' }, { status: 403 });
  if (!SERVICE_ROLE_KEY) return NextResponse.json({ error: 'Server belum dikonfigurasi (SERVICE_ROLE_KEY)' }, { status: 500 });

  const body = await req.json().catch(() => null);
  const kontak = typeof body?.kontak === 'string' ? body.kontak.trim() : '';
  if (!/^[0-9A-Za-z_.:-]{3,64}$/.test(kontak)) return NextResponse.json({ error: 'ID kontak tidak valid' }, { status: 400 });

  // Tentukan cakupan (session chat_logs dan bot_source) dari kanal, tidak pernah dari input bebas
  let session: string;
  let botSource: string;
  if (body?.kanal === 'wa') {
    const nomor = String(body?.nomor ?? '');
    if (!(nomor in NOMOR_LABELS)) return NextResponse.json({ error: 'nomor tidak valid' }, { status: 400 });
    session = NOMOR_LABELS[nomor as Nomor];
    botSource = nomor;
  } else if (body?.kanal === 'ig' || body?.kanal === 'fb') {
    const k = META_CHANNELS[body.kanal as MetaChannel];
    session = k.session;
    botSource = k.botSource;
  } else {
    return NextResponse.json({ error: 'kanal tidak valid' }, { status: 400 });
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const orKontak = `nomor_wa.eq.${kontak},platform_user_id.eq.${kontak}`;

  if (body?.dryRun === true) {
    const [chat, keputusan, buku, esk, aduan] = await Promise.all([
      db.from('chat_logs').select('id', { count: 'exact', head: true }).eq('session', session).eq('nomor_wa', kontak),
      db.from('bot_decision_log').select('id', { count: 'exact', head: true }).eq('bot_source', botSource).or(orKontak),
      db.from('phonebook').select('id', { count: 'exact', head: true }).eq('bot_source', botSource).or(orKontak),
      db.from('escalations').select('id', { count: 'exact', head: true }).eq('bot_source', botSource).or(orKontak),
      db.from('aduan_tickets').select('id', { count: 'exact', head: true }).or(orKontak),
    ]);
    const gagal = [chat, keputusan, buku, esk, aduan].find((r) => r.error);
    if (gagal) return NextResponse.json({ error: 'Gagal menghitung data kontak' }, { status: 500 });
    return NextResponse.json({
      kontak,
      pesanChat: chat.count ?? 0,
      logKeputusanBot: keputusan.count ?? 0,
      phonebook: buku.count ?? 0,
      tiketEskalasi: esk.count ?? 0,
      tiketAduan: aduan.count ?? 0,
    });
  }

  if (body?.konfirmasi !== true) return NextResponse.json({ error: 'Konfirmasi diperlukan' }, { status: 400 });
  if (body?.konfirmasiKontak !== kontak) return NextResponse.json({ error: 'Konfirmasi ID kontak tidak cocok' }, { status: 400 });

  // Semua penghapusan memakai filter kontak + kanal; tidak ada hapus tanpa filter.
  const c = await db.from('chat_logs').delete({ count: 'exact' }).eq('session', session).eq('nomor_wa', kontak);
  const k = await db.from('bot_decision_log').delete({ count: 'exact' }).eq('bot_source', botSource).or(orKontak);
  const p = await db.from('phonebook').delete({ count: 'exact' }).eq('bot_source', botSource).or(orKontak);
  if (c.error || k.error || p.error) {
    return NextResponse.json({ error: 'Sebagian data gagal dihapus. Coba lagi (aman diulang).' }, { status: 500 });
  }

  console.log(`[chat-hapus-riwayat] ${caller.displayName} menghapus riwayat ${botSource}/${kontak}; chat=${c.count} log=${k.count} phonebook=${p.count}`);
  return NextResponse.json({ ok: true, pesanChat: c.count ?? 0, logKeputusanBot: k.count ?? 0, phonebook: p.count ?? 0 });
}
