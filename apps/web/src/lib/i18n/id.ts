/**
 * Bahasa Indonesia interface text (PRD PWA-3). Every string the app shows lives here,
 * keyed by ID, so other languages can be added as separate catalogues. Keys that match
 * an API `message_key` are shown for that error (DESIGN 7.1).
 */
export const id = {
  'app.name': 'SetorSampah',
  'app.tagline': 'Setor sampah terpilah, dijemput dari rumah.',

  'common.online': 'Online',
  'common.offline': 'Offline',
  'common.offline_banner': 'Anda sedang offline. Data yang tampil mungkin bukan yang terbaru.',
  'common.loading': 'Memuat…',
  'common.back': 'Kembali',
  'common.next': 'Lanjut',
  'common.save': 'Simpan',
  'common.saving': 'Menyimpan…',
  'common.sending': 'Mengirim…',
  'common.retry': 'Coba lagi',
  'common.step': 'Langkah {n} dari {total}',
  'common.coming_soon': 'Segera hadir',

  'error.not_found': 'Halaman atau data tidak ditemukan.',
  'error.internal': 'Terjadi kendala. Coba lagi.',
  'error.validation_failed': 'Isian belum lengkap atau tidak sesuai.',
  'error.request_failed': 'Permintaan tidak dapat diproses.',
  'error.forbidden': 'Anda tidak punya akses untuk tindakan ini.',
  'error.network': 'Tidak terhubung ke server. Periksa internet Anda, lalu coba lagi.',

  'ledger.account_not_found': 'Saldo tidak ditemukan.',
  'ledger.insufficient_balance': 'Saldo tidak cukup.',
  'ledger.owed_outstanding':
    'Pencairan belum bisa diajukan karena masih ada kewajiban dari sengketa. Hubungi bank sampah.',
  'ledger.invalid_amount': 'Jumlah tidak valid.',
  'ledger.reason_required': 'Alasan wajib diisi.',

  // Errors from the identity API.
  'auth.required': 'Sesi Anda sudah berakhir. Silakan masuk lagi.',
  'auth.account_exists': 'Nomor ini sudah terdaftar. Silakan masuk.',
  'auth.account_not_active': 'Akun dengan nomor ini belum aktif atau sedang ditangguhkan.',
  'auth.account_not_found': 'Akun tidak ditemukan.',
  'auth.account_suspended': 'Akun Anda ditangguhkan. Hubungi bank sampah atau layanan bantuan.',
  'auth.already_staff': 'Nomor ini sudah terdaftar sebagai petugas atau operator.',
  'auth.balance_remaining': 'Saldo Anda masih ada. Cairkan dulu, atau pilih untuk merelakannya.',
  'auth.date_of_birth_invalid': 'Tanggal lahir tidak valid.',
  'auth.guardian_already_answered': 'Persetujuan untuk akun ini sudah tercatat.',
  'auth.guardian_link_invalid': 'Tautan ini sudah tidak berlaku atau kedaluwarsa.',
  'auth.guardian_phone_same': 'Nomor orang tua/wali harus berbeda dari nomor Anda.',
  'auth.guardian_required': 'Karena usia Anda di bawah 18 tahun, isi data orang tua/wali.',
  'auth.login_failed': 'Email atau kata sandi salah.',
  'auth.message_not_sent': 'Pesan tidak terkirim. Coba lagi beberapa saat lagi.',
  'auth.mode_not_available': 'Mode ini tidak tersedia untuk akun Anda.',
  'auth.no_access': 'Akun ini tidak punya akses ke halaman ini.',
  'auth.otp_attempts_exceeded': 'Terlalu banyak kode salah. Minta kode baru.',
  'auth.otp_expired': 'Kode sudah kedaluwarsa. Minta kode baru.',
  'auth.otp_hourly_limit': 'Terlalu banyak permintaan kode. Coba lagi nanti.',
  'auth.otp_invalid': 'Kode tidak berlaku. Minta kode baru.',
  'auth.otp_resend_too_soon': 'Tunggu sebentar sebelum meminta kode lagi.',
  'auth.otp_wrong': 'Kode salah.',
  'auth.phone_taken': 'Nomor ini sudah dipakai akun lain.',
  'auth.pin_already_set': 'PIN untuk akun ini sudah dibuat. Silakan masuk.',
  'auth.pin_locked': 'PIN terkunci sementara karena terlalu banyak salah.',
  'auth.pin_not_set': 'Akun ini belum punya PIN.',
  'auth.pin_reset_needs_approval':
    'Atur ulang PIN perlu disetujui operator bank sampah terlebih dahulu.',
  'auth.pin_reset_required':
    'PIN dikunci karena terlalu sering salah dalam 24 jam. Atur ulang PIN untuk melanjutkan.',
  'auth.pin_weak': 'PIN terlalu mudah ditebak. Pilih PIN lain.',
  'auth.pin_wrong': 'PIN salah.',
  'auth.proof_invalid': 'Waktu untuk masuk sudah habis. Minta kode baru.',
  'auth.totp_required': 'Masukkan kode dari aplikasi autentikator.',
  'auth.totp_wrong': 'Kode autentikator salah.',

  // The same errors with the numbers the API sends in `details`.
  'auth.otp_wrong_left': 'Kode salah. Sisa {n} kali percobaan.',
  'auth.otp_wait_seconds': 'Tunggu {n} detik sebelum meminta kode lagi.',
  'auth.otp_wait_minutes': 'Terlalu banyak permintaan kode. Coba lagi dalam {n} menit.',
  'auth.pin_wrong_left': 'PIN salah. Sisa {n} kali sebelum PIN dikunci 30 menit.',
  'auth.pin_locked_until': 'PIN terkunci sampai pukul {time}. Coba lagi setelah itu.',
  'pin.problem.format': 'PIN harus 6 angka.',
  'pin.problem.repeated': 'PIN tidak boleh angka yang sama semua, misalnya 111111.',
  'pin.problem.sequence': 'PIN tidak boleh angka berurutan, misalnya 123456.',
  'pin.problem.common': 'PIN ini terlalu umum. Pilih kombinasi lain.',

  'login.title': 'Masuk atau daftar',
  'login.intro': 'Masukkan nomor HP Anda. Kami kirim kode lewat WhatsApp.',
  'login.phone_label': 'Nomor HP',
  'login.phone_hint': 'Contoh: 0812 3456 7890',
  'login.phone_invalid':
    'Nomor HP belum benar. Gunakan nomor seluler Indonesia, misalnya 0812 3456 7890.',
  'login.send_code': 'Kirim kode',
  'login.staff_link': 'Operator atau admin di komputer? Masuk dengan email',
  'login.session_expired': 'Sesi Anda berakhir. Masuk lagi untuk melanjutkan.',

  'otp.title': 'Masukkan kode',
  'otp.sent_whatsapp': 'Kode 6 angka dikirim lewat WhatsApp ke {phone}.',
  'otp.sent_sms': 'Kode 6 angka dikirim lewat SMS ke {phone}.',
  'otp.code_label': 'Kode 6 angka',
  'otp.expires_note': 'Kode berlaku 5 menit.',
  'otp.resend_in': 'Kirim ulang dalam {time}',
  'otp.resend': 'Kirim ulang kode',
  'otp.resend_sms': 'Kirim lewat SMS',
  'otp.resent': 'Kode baru sudah dikirim.',
  'otp.change_number': 'Ganti nomor',

  'pin.title': 'Masukkan PIN',
  'pin.new_device': 'Perangkat ini belum dikenal. Masukkan PIN Anda untuk melanjutkan.',
  'pin.forgot': 'Lupa PIN?',
  'pin.entered': '{n} dari 6 angka dimasukkan',
  'pin.delete_digit': 'Hapus angka',
  'pin.create_title': 'Buat PIN',
  'pin.create_label': 'Buat PIN 6 angka',
  'pin.create_hint':
    'PIN dipakai saat masuk di perangkat baru dan untuk pencairan saldo. Jangan beri tahu siapa pun, termasuk petugas.',
  'pin.confirm_label': 'Ulangi PIN',
  'pin.mismatch': 'PIN tidak sama. Ulangi dari awal.',
  'pin.first_time': 'Akun Anda belum punya PIN. Buat PIN sekarang.',
  'pin.reset_link': 'Atur ulang PIN',

  'reset.title': 'Atur ulang PIN',
  'reset.checking': 'Memeriksa akun Anda…',
  'reset.direct': 'Buat PIN baru untuk akun Anda.',
  'reset.approved': 'Operator sudah menyetujui. Buat PIN baru.',
  'reset.waiting_title': 'Perlu persetujuan operator',
  'reset.waiting_body':
    'Karena akun Anda masih punya saldo, operator bank sampah perlu mencocokkan nama Anda secara langsung. Datangi salah satu bank sampah ini:',
  'reset.waiting_after':
    'Setelah operator menyetujui, masuk lagi dengan nomor HP Anda dan pilih "Lupa PIN?" untuk membuat PIN baru. Persetujuan berlaku 7 hari.',

  'register.title': 'Daftar',
  'register.details_title': 'Data diri',
  'register.name_label': 'Nama lengkap',
  'register.dob_label': 'Tanggal lahir',
  'register.guardian_title': 'Orang tua atau wali',
  'register.guardian_intro':
    'Karena usia Anda di bawah 18 tahun, orang tua atau wali perlu menyetujui. Kami kirim tautan persetujuan lewat WhatsApp. Sebelum disetujui, Anda bisa melihat harga dan profil, tetapi belum bisa memesan penjemputan.',
  'register.guardian_name_label': 'Nama orang tua/wali',
  'register.guardian_phone_label': 'Nomor HP orang tua/wali',
  'register.accept_terms': 'Saya menyetujui Syarat Penggunaan SetorSampah.',
  'register.accept_privacy': 'Saya setuju data pribadi saya diproses sesuai Pemberitahuan Privasi.',
  'register.read_terms': 'Baca Syarat Penggunaan',
  'register.read_privacy': 'Baca Pemberitahuan Privasi',
  'register.create': 'Buat akun',

  'mode.title': 'Masuk sebagai',
  'mode.depositor': 'Penyetor',
  'mode.depositor_hint': 'Setor sampah, lihat saldo dan riwayat.',
  'mode.collector': 'Petugas',
  'mode.collector_hint': 'Jemput dan timbang sampah penyetor.',
  'mode.operator': 'Operator',
  'mode.operator_hint': 'Atur penjemputan, petugas dan pencairan.',
  'mode.admin': 'Admin platform',
  'mode.admin_hint': 'Kelola bank sampah dan pengguna.',
  'mode.change_note': 'Mode bisa diganti nanti dari menu Akun.',

  'home.greeting': 'Halo, {name}',
  'home.welcome': 'Akun Anda sudah dibuat.',
  'home.guardian_pending':
    'Menunggu persetujuan orang tua/wali. Kami sudah mengirim tautan lewat WhatsApp ke wali Anda. Setelah disetujui, Anda bisa memesan penjemputan.',
  'home.next_title': 'Langkah berikutnya',
  'home.next_address': 'Tambahkan alamat penjemputan',
  'home.collector_note': 'Daftar penjemputan hari ini akan tampil di sini.',
  'home.operator_pin_resets': 'Permintaan reset PIN',
  'home.account': 'Akun',
  'home.mode_label': 'Mode: {mode}',

  'account.title': 'Akun',
  'account.name_label': 'Nama',
  'account.saved': 'Nama disimpan.',
  'account.phone_label': 'Nomor HP',
  'account.change_phone': 'Ganti nomor HP',
  'account.mode_label': 'Mode',
  'account.change_mode': 'Ganti mode',
  'account.guardian_label': 'Persetujuan orang tua/wali',
  'account.guardian_pending': 'Menunggu',
  'account.guardian_given': 'Sudah disetujui',
  'account.guardian_withdrawn': 'Ditarik',
  'account.logout': 'Keluar',
  'account.delete': 'Hapus akun',
  'account.phone_changed': 'Nomor HP diganti. Pemberitahuan dikirim ke nomor lama.',
  'account.deleted': 'Akun Anda sudah dihapus.',
  'account.logged_out': 'Anda sudah keluar.',

  'phone.title': 'Ganti nomor HP',
  'phone.intro': 'Masukkan nomor baru. Kami kirim kode ke nomor itu.',
  'phone.new_label': 'Nomor HP baru',
  'phone.code_sent': 'Kode dikirim ke {phone}. Masukkan kode, lalu PIN Anda.',
  'phone.pin_label': 'PIN Anda',

  'delete.title': 'Hapus akun',
  'delete.removed':
    'Yang dihapus: nama, nomor HP, tanggal lahir, alamat, data orang tua/wali dan rekening pencairan.',
  'delete.kept':
    'Yang tetap disimpan selama masa retensi: catatan penjemputan, saldo dan pencairan, tanpa data pribadi Anda.',
  'delete.irreversible': 'Akun yang dihapus tidak bisa dipulihkan.',
  'delete.pin_label': 'Masukkan PIN untuk menghapus akun',
  'delete.balance':
    'Saldo Anda masih {amount}. Cairkan dulu di menu Saldo, atau relakan saldo ini.',
  'delete.forfeit': 'Saya merelakan saldo {amount} dan tetap menghapus akun.',
  'delete.confirm': 'Hapus akun saya',

  'guardian.title': 'Persetujuan orang tua/wali',
  'guardian.intro':
    '{name} mendaftar di SetorSampah dan mencantumkan Anda sebagai orang tua atau wali.',
  'guardian.what':
    'SetorSampah adalah layanan penjemputan sampah terpilah dari rumah oleh bank sampah. Hasil timbangan menjadi saldo yang bisa dicairkan.',
  'guardian.data':
    'Data {name} yang kami proses: nama, tanggal lahir, nomor HP, alamat penjemputan, riwayat setor, saldo dan pencairan. Pencairan untuk anak di bawah 18 tahun hanya tunai, dan Anda diberi tahu lewat WhatsApp setiap kali pencairan dibayar.',
  'guardian.withdraw': 'Anda bisa menarik persetujuan kapan saja melalui layanan bantuan.',
  'guardian.ignore':
    'Tidak setuju? Abaikan saja pesan ini. Akun akan dihapus otomatis bila tidak disetujui dalam 7 hari.',
  'guardian.send_code': 'Kirim kode ke {phone}',
  'guardian.code_intro':
    'Masukkan kode yang dikirim ke {phone} untuk memastikan nomor ini milik Anda.',
  'guardian.consent': 'Saya setuju',
  'guardian.done': 'Terima kasih. Akun {name} sudah aktif.',
  'guardian.read_privacy': 'Baca Pemberitahuan Privasi',

  'admin.login_title': 'Masuk admin',
  'admin.login_intro': 'Untuk operator bank sampah dan admin platform.',
  'admin.email_label': 'Email',
  'admin.password_label': 'Kata sandi',
  'admin.totp_label': 'Kode autentikator (6 angka)',
  'admin.login': 'Masuk',
  'admin.phone_link': 'Penyetor atau petugas? Masuk dengan nomor HP',
  'admin.dashboard': 'Dashboard',
  'admin.signed_in_as': 'Masuk sebagai {name} ({role})',
  'admin.menu_note': 'Menu pengelolaan ditambahkan pada tahap berikutnya.',

  'opsreset.title': 'Permintaan reset PIN',
  'opsreset.intro':
    'Penyetor yang lupa PIN dan masih punya saldo perlu diperiksa langsung. Cocokkan nama dengan orangnya sebelum menyetujui.',
  'opsreset.empty': 'Tidak ada permintaan reset PIN.',
  'opsreset.requested_at': 'Diajukan {date}',
  'opsreset.name_checked': 'Nama sudah dicek langsung',
  'opsreset.approve': 'Setujui reset PIN',
  'opsreset.approved':
    'Reset PIN untuk {name} disetujui. Minta penyetor masuk lagi dan memilih "Lupa PIN?".',

  'legal.version': 'Versi {version}',
  'legal.draft_note':
    'Ringkasan ini masih menunggu tinjauan hukum dan dapat berubah sebelum peluncuran.',
  'terms.title': 'Syarat Penggunaan',
  'terms.p1':
    'SetorSampah menghubungkan Anda dengan bank sampah di wilayah Anda untuk menjemput sampah terpilah dari rumah.',
  'terms.p2':
    'Harga per kilogram ditetapkan oleh masing-masing bank sampah. Nilai akhir ditentukan saat sampah ditimbang di lokasi dan Anda konfirmasi.',
  'terms.p3':
    'Saldo tercatat per bank sampah dan dicairkan oleh bank sampah tersebut dengan metode yang tersedia.',
  'terms.p4':
    'Jaga kerahasiaan PIN Anda. Sebutkan kode penjemputan hanya setelah Anda setuju dengan hasil timbangan.',
  'terms.p5':
    'Akun dapat ditangguhkan bila ada penyalahgunaan, misalnya pemalsuan timbangan atau identitas.',
  'privacy.title': 'Pemberitahuan Privasi',
  'privacy.p1':
    'Data yang kami kumpulkan: nama, nomor HP, tanggal lahir, alamat dan titik peta penjemputan, foto timbangan, riwayat setor, saldo, serta rekening pencairan bila Anda mengisinya.',
  'privacy.p2':
    'Tujuannya: menjadwalkan penjemputan, menghitung dan mencatat saldo, memproses pencairan, dan mencegah kecurangan.',
  'privacy.p3':
    'Data hanya dibagikan kepada bank sampah dan petugas yang melayani Anda, sebatas yang diperlukan. Nomor rekening disimpan terenkripsi.',
  'privacy.p4':
    'Untuk pengguna di bawah 18 tahun, data diproses setelah orang tua atau wali menyetujui.',
  'privacy.p5':
    'Anda bisa mengubah data dan menghapus akun dari menu Akun. Catatan transaksi disimpan tanpa data pribadi selama masa retensi.',
} as const;

export type MessageKey = keyof typeof id;
