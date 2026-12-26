/**
 * Meneruskan /api/* ke Worker laporan (backend/) lewat service binding.
 *
 * Alamat *.workers.dev diblokir sebagian operator seluler, sedangkan alamat
 * situs ini tidak. Permintaan diteruskan utuh, termasuk CF-Connecting-IP dan
 * Origin, jadi batas per IP, Turnstile, dan pemeriksaan origin tetap di Worker.
 */
export async function onRequest({ request, env }) {
  try {
    return await env.LAPORAN.fetch(request);
  } catch (err) {
    console.error('[api] Worker laporan tidak bisa dihubungi');
    return Response.json(
      { ok: false, error: 'Server laporan sedang tidak bisa dihubungi. Coba lagi nanti.' },
      { status: 502, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }
}
