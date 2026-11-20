/**
 * What every notification says, in Bahasa Indonesia (PWA-3, DESIGN 9). One text serves
 * both a push and a WhatsApp message; the WhatsApp copy adds the link at the end. The
 * templates sent by WhatsApp are the ones listed for approval in DESIGN 9.
 */
import { formatRupiah } from '@setorsampah/shared';
import type { NotificationTemplate } from './outbox';

export interface Rendered {
  title: string;
  body: string;
  /** A path in the app, opened when the notification is tapped. */
  path: string;
}

type Payload = Record<string, unknown>;

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;
const money = (value: unknown): string =>
  typeof value === 'number' && Number.isSafeInteger(value) ? formatRupiah(value) : '';

const pickup = (p: Payload) => `/penjemputan/${str(p.pickupId)}`;
const collectorPickup = (p: Payload) => `/petugas/${str(p.pickupId)}`;

const TEXTS: Record<NotificationTemplate, (p: Payload) => Rendered> = {
  pickup_assigned: (p) => ({
    title: 'Petugas sudah ditugaskan',
    body: `${str(p.collectorName, 'Petugas')} akan menjemput sampah Anda sesuai jadwal.`,
    path: pickup(p),
  }),
  pickup_started: (p) => ({
    title: 'Petugas dalam perjalanan',
    body: 'Petugas sedang menuju alamat Anda. Siapkan sampah yang sudah dipilah.',
    path: pickup(p),
  }),
  pickup_arrived: (p) => ({
    title: 'Petugas sudah tiba',
    body: 'Petugas SetorSampah sudah tiba di alamat Anda untuk menimbang sampah.',
    path: pickup(p),
  }),
  pickup_awaiting_confirmation: (p) => ({
    title: 'Hasil timbangan siap',
    body:
      p.netZero === true
        ? 'Hasil timbangan siap. Nilai sampah lebih kecil dari biaya jemput, jadi saldo tidak bertambah. Periksa lalu konfirmasi atau tolak.'
        : `Hasil timbangan siap: ${money(p.net)} masuk ke saldo setelah Anda konfirmasi.`,
    path: pickup(p),
  }),
  pickup_confirm_needed: (p) => ({
    title: 'Konfirmasi di HP Anda',
    body: 'Kode dari petugas tidak bisa dipakai. Buka SetorSampah dan konfirmasi hasil timbangan.',
    path: pickup(p),
  }),
  confirmation_reminder: (p) => ({
    title: 'Hasil timbangan menunggu',
    body:
      p.reminder === 2
        ? 'Besok batas terakhir konfirmasi. Setelah itu penjemputan kedaluwarsa tanpa saldo.'
        : 'Hasil timbangan Anda belum dikonfirmasi. Periksa lalu konfirmasi atau tolak.',
    path: pickup(p),
  }),
  pickup_completed: (p) => ({
    title: 'Penjemputan selesai',
    body: `Terima kasih. ${money(p.net)} sudah masuk ke saldo Anda.`,
    path: pickup(p),
  }),
  pickup_cancelled: (p) => ({
    title: 'Penjemputan dibatalkan',
    body: 'Penjemputan Anda dibatalkan. Silakan pesan jadwal lain.',
    path: pickup(p),
  }),
  pickup_failed: (p) => ({
    title: 'Penjemputan tidak berhasil',
    body: 'Petugas tidak bisa menyelesaikan penjemputan. Lihat alasannya di aplikasi.',
    path: pickup(p),
  }),
  pickup_expired: (p) => ({
    title: 'Penjemputan kedaluwarsa',
    body: 'Hasil timbangan tidak dikonfirmasi dalam 7 hari, jadi penjemputan kedaluwarsa tanpa saldo.',
    path: pickup(p),
  }),
  price_drop: (p) => ({
    title: 'Harga turun',
    body: `Harga salah satu kategori di pesanan Anda turun dari ${money(p.oldPricePerKg)} menjadi ${money(p.newPricePerKg)}/kg. Anda boleh membatalkan.`,
    path: pickup(p),
  }),
  category_disabled: (p) => ({
    title: 'Kategori tidak diterima lagi',
    body: 'Bank sampah tidak lagi menerima salah satu kategori di pesanan Anda. Kategori itu tidak akan ditimbang.',
    path: pickup(p),
  }),
  booking_blocked: () => ({
    title: 'Pemesanan diblokir sementara',
    body: 'Karena 3 kali tidak ada di tempat dalam 30 hari, pemesanan diblokir selama 14 hari.',
    path: '/',
  }),
  pickup_assigned_collector: (p) => ({
    title: 'Penjemputan baru',
    body: 'Ada penjemputan baru di daftar Anda.',
    path: collectorPickup(p),
  }),
  pickup_reassigned_collector: () => ({
    title: 'Penjemputan dialihkan',
    body: 'Satu penjemputan dialihkan ke petugas lain.',
    path: '/petugas',
  }),
  pickup_cancelled_collector: () => ({
    title: 'Penjemputan dibatalkan',
    body: 'Satu penjemputan di daftar Anda dibatalkan. Buka daftar untuk melihat apakah sampah perlu dikembalikan.',
    path: '/petugas',
  }),
  pickup_rejected_collector: (p) => ({
    title: 'Hasil timbangan ditolak',
    body:
      p.reweigh === true
        ? 'Penyetor menolak hasil timbangan. Timbang ulang sekali lagi.'
        : 'Penyetor menolak lagi. Penjemputan dibatalkan, kembalikan sampahnya.',
    path: collectorPickup(p),
  }),
  payout_requested: () => ({
    title: 'Pengajuan pencairan baru',
    body: 'Ada pengajuan pencairan baru di bank sampah Anda.',
    path: '/operator/pencairan',
  }),
  payout_paid: (p) => ({
    title: 'Pencairan dibayar',
    body: `Bank sampah sudah membayar ${money(p.amount)}. Buka SetorSampah dan tandai Diterima.`,
    path: '/saldo',
  }),
  payout_paid_guardian: (p) => ({
    title: 'Pencairan dibayar',
    body: `Bank sampah sudah membayar pencairan ${money(p.amount)} kepada anak Anda di SetorSampah.`,
    path: '/',
  }),
  payout_cancelled: () => ({
    title: 'Pencairan dibatalkan',
    body: 'Bank sampah membatalkan pengajuan pencairan Anda. Saldo sudah dikembalikan.',
    path: '/saldo',
  }),
  dispute_opened: () => ({
    title: 'Laporan masalah baru',
    body: 'Penyetor melaporkan masalah. Jawab dalam 2 hari.',
    path: '/operator/sengketa',
  }),
  dispute_decided: (p) => ({
    title: p.decision === 'upheld' ? 'Laporan diterima' : 'Laporan ditolak',
    body: `Keputusan tim SetorSampah: ${str(p.reason)}`,
    path: p.subject === 'payout' ? '/saldo' : '/riwayat',
  }),
  ops_alert: (p) => ({
    title: 'Perlu ditangani',
    body: OPS_ALERT_TEXT[str(p.kind)] ?? 'Ada masalah baru di daftar Anda.',
    path: str(p.kind).startsWith('payout') ? '/operator/pencairan' : '/operator/penjemputan',
  }),
  pin_reset_requested: () => ({
    title: 'Permintaan reset PIN',
    body: 'Seorang penyetor meminta reset PIN. Cek namanya langsung sebelum menyetujui.',
    path: '/operator/reset-pin',
  }),
};

const OPS_ALERT_TEXT: Record<string, string> = {
  unassigned_soon: 'Ada penjemputan yang belum ditugaskan, jadwalnya mulai kurang dari 2 jam lagi.',
  never_started: 'Petugas belum berangkat sampai jadwal penjemputan berakhir.',
  code_rejected: 'Kode offline dari petugas ditolak. Penyetor diminta konfirmasi.',
  payout_overdue: 'Ada pengajuan pencairan yang belum dibayar lebih dari 3 hari.',
  handover_missing: 'Ada petugas yang belum serah terima sampah.',
};

export function render(template: string, payload: Payload): Rendered {
  const text = TEXTS[template as NotificationTemplate];
  return text
    ? text(payload)
    : { title: 'SetorSampah', body: 'Ada pemberitahuan baru.', path: '/' };
}

/** The WhatsApp copy: the text and a link to open it (DESIGN 9). */
export function whatsappText(rendered: Rendered, baseUrl: string): string {
  return `${rendered.body} ${baseUrl}${rendered.path}`;
}
