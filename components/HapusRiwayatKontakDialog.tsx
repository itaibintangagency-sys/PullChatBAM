'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface Ringkasan {
  pesanChat: number;
  logKeputusanBot: number;
  phonebook: number;
  tiketEskalasi: number;
  tiketAduan: number;
}

type Langkah = 'ringkasan' | 'ketik';

interface Props {
  kanal: 'wa' | 'ig' | 'fb';
  nomor?: string; // wajib untuk kanal wa
  kontak: string;
  nama: string | null;
  onClose: () => void;
  onDone: (pesan: string) => void;
}

async function panggil(body: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession();
  const res = await fetch('/api/chat-hapus-riwayat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, json };
}

// Pop up hapus seluruh riwayat satu kontak (khusus Super Admin). Dua langkah: lihat jumlah, lalu ketik ID kontak.
export function HapusRiwayatKontakDialog({ kanal, nomor, kontak, nama, onClose, onDone }: Props) {
  const [langkah, setLangkah] = useState<Langkah>('ringkasan');
  const [ringkas, setRingkas] = useState<Ringkasan | null>(null);
  const [ketik, setKetik] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let batal = false;
    panggil({ kanal, nomor, kontak, dryRun: true }).then((r) => {
      if (batal) return;
      if (r.ok) setRingkas(r.json as Ringkasan);
      else setError(r.json.error || 'Gagal memuat ringkasan.');
    });
    return () => {
      batal = true;
    };
  }, [kanal, nomor, kontak]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function hapus() {
    setBusy(true);
    setError('');
    const r = await panggil({ kanal, nomor, kontak, konfirmasi: true, konfirmasiKontak: ketik.trim() });
    setBusy(false);
    if (!r.ok) {
      setError(r.json.error || 'Gagal menghapus.');
      return;
    }
    onDone(
      `Riwayat ${kontak} dihapus: ${r.json.pesanChat} pesan, ${r.json.logKeputusanBot} catatan keputusan bot, ${r.json.phonebook} data kontak. Bot akan menganggapnya pelanggan baru.`
    );
  }

  const btn = 'rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50';
  const adaTiket = ringkas ? ringkas.tiketEskalasi + ringkas.tiketAduan > 0 : false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hapus-riwayat-judul"
      onClick={() => !busy && onClose()}
    >
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 id="hapus-riwayat-judul" className="text-base font-medium text-gray-900">
          Hapus seluruh riwayat kontak ini?
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          {nama || '-'} · {kontak}
        </p>

        {langkah === 'ringkasan' && (
          <>
            {ringkas ? (
              <>
                <p className="mt-3 text-sm text-gray-700">Yang akan terhapus permanen:</p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-700">
                  <li>{ringkas.pesanChat} pesan chat</li>
                  <li>{ringkas.logKeputusanBot} catatan keputusan bot</li>
                  <li>{ringkas.phonebook} data kontak (sesi bot), jadi bot memperlakukannya sebagai pelanggan baru</li>
                </ul>
                {adaTiket && (
                  <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                    Kontak ini punya {ringkas.tiketEskalasi} tiket eskalasi dan {ringkas.tiketAduan} tiket aduan. Tiket TIDAK ikut
                    terhapus karena bisa dipakai staf.
                  </p>
                )}
              </>
            ) : (
              <p className="mt-3 text-xs text-gray-500">{error ? '' : 'Menghitung...'}</p>
            )}
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`} onClick={onClose}>
                Batal
              </button>
              <button className={`${btn} bg-red-600 text-white hover:bg-red-700`} onClick={() => setLangkah('ketik')} disabled={!ringkas}>
                Lanjut
              </button>
            </div>
          </>
        )}

        {langkah === 'ketik' && ringkas && (
          <>
            <p className="mt-3 text-sm text-gray-700">
              Tindakan ini tidak bisa dibatalkan. Untuk melanjutkan, ketik ID kontak <span className="font-mono font-medium">{kontak}</span>:
            </p>
            <input
              value={ketik}
              onChange={(e) => setKetik(e.target.value)}
              className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm"
              autoFocus
              disabled={busy}
            />
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`} onClick={() => setLangkah('ringkasan')} disabled={busy}>
                Kembali
              </button>
              <button
                className={`${btn} bg-red-600 text-white hover:bg-red-700`}
                onClick={() => void hapus()}
                disabled={busy || ketik.trim() !== kontak}
              >
                {busy ? 'Menghapus...' : 'Hapus permanen'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
