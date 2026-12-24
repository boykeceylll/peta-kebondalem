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
  // Server OSRM untuk rute. Default memakai server demo publik (batas wajar).
  osrmUrl: 'https://router.project-osrm.org',
};
