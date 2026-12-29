/**
 * A publisher's content host (spec: Content hosts) as one fetch-style handler, for Node or Workers. It answers
 * GET /files/<sha256> with the file, the same for everyone, and nothing else. It reads no header of the request, sets no
 * cookies and logs nothing. Whoever runs it must also turn off request logs in front of it (CDN, firewall, load balancer).
 */
const HEADERS = {
  'access-control-allow-origin': '*',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  // Files are for course mode to load, not pages to visit: opened directly, a chapter can run and load nothing.
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
};

/** @param {(sha256: string) => Promise<{ body: any, type: string } | null>} file */
export function createContentHost(file) {
  const refuse = (status) => new Response(null, { status, headers: { ...HEADERS, 'cache-control': 'no-store' } });
  /** @param {{ url: string, method: string }} request */
  return async function handle({ url, method }) {
    if (method !== 'GET') return refuse(405);
    const { pathname, search } = new URL(url);
    const sha = pathname.match(/^\/files\/([0-9a-f]{64})$/)?.[1];
    if (!sha || search) return refuse(404);
    try {
      const f = await file(sha);
      return f ? new Response(f.body, { headers: { ...HEADERS, 'content-type': f.type, 'cache-control': 'public, max-age=31536000, immutable' } }) : refuse(404);
    } catch { return refuse(503); }
  };
}
