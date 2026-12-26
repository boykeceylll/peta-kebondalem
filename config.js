// Konfigurasi situs (opsional). File ini ikut terunduh di browser — jangan
// menaruh rahasia/API key rahasia di sini.
window.PETA_CONFIG = {
  // Repo GitHub (format "username/nama-repo") agar laporan warga bisa langsung
  // dibuat sebagai GitHub Issue gratis: contoh 'budi/peta-kebondalem'.
  githubRepo: '',
  // Jalur utama laporan: URL Google Form (https://forms.gle/... atau
  // https://docs.google.com/forms/...). Kosong = layanan laporan belum aktif.
  googleFormUrl: '',
  // Opsional: email pengelola untuk menerima laporan (mailto:).
  kontakEmail: '',
  // Opsional (Fase 2): URL backend Cloudflare Worker laporan warga, mis.
  // 'https://peta-kebondalem-laporan.NAMA.workers.dev' (tanpa garis miring akhir).
  // Dipakai alamat situs sendiri karena *.workers.dev diblokir sebagian operator;
  // functions/api/ meneruskannya ke Worker.
  // Kosong = alur lama (salin/GitHub/Google Form/email) tetap dipakai.
  laporanApiUrl: 'https://peta-kebondalem.pages.dev',
  // Opsional: sitekey publik Turnstile Cloudflare (bukan secret!). Isi bila
  // backend mewajibkan Turnstile; widget dimuat dari challenges.cloudflare.com.
  turnstileSiteKey: '0x4AAAAAAHCTcxK983iDeStw',
  // Server OSRM untuk rute. Default memakai server demo publik (batas wajar).
  osrmUrl: 'https://router.project-osrm.org',
};
