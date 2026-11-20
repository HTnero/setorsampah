/**
 * Bahasa Indonesia interface text (PRD PWA-3). Every string the app shows lives here,
 * keyed by ID, so other languages can be added as separate catalogues.
 */
export const id = {
  'app.name': 'SetorSampah',
  'app.tagline': 'Setor sampah terpilah, dijemput dari rumah.',
  'home.status_title': 'Status sistem',
  'home.server_label': 'Server',
  'home.server_checking': 'Memeriksa…',
  'home.server_ok': 'Aktif',
  'home.server_down': 'Tidak terhubung',
  'home.connection_label': 'Koneksi',
  'home.phase_note': 'Tahap 0: kerangka aplikasi. Fitur ditambahkan bertahap.',
  'common.online': 'Online',
  'common.offline': 'Offline',
  'common.offline_banner': 'Anda sedang offline. Data yang tampil mungkin bukan yang terbaru.',
  'error.not_found': 'Halaman atau data tidak ditemukan.',
  'error.internal': 'Terjadi kendala. Coba lagi.',
  'error.validation_failed': 'Isian belum lengkap atau tidak sesuai.',
  'error.request_failed': 'Permintaan tidak dapat diproses.',
  'error.forbidden': 'Anda tidak punya akses untuk tindakan ini.',
  'ledger.account_not_found': 'Saldo tidak ditemukan.',
  'ledger.insufficient_balance': 'Saldo tidak cukup.',
  'ledger.owed_outstanding':
    'Pencairan belum bisa diajukan karena masih ada kewajiban dari sengketa. Hubungi bank sampah.',
  'ledger.invalid_amount': 'Jumlah tidak valid.',
  'ledger.reason_required': 'Alasan wajib diisi.',
} as const;

export type MessageKey = keyof typeof id;
