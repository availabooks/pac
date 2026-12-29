/**
 * A vendor's item API, reached through the operator's Oblivious HTTP relay (spec: Item API, transport option C).
 * The operator relays the requests but cannot read them; the vendor reads them but sees only the relay's address.
 * The vendor's gateway key comes through the relay too, so it is trusted only if the vendor's registered key signed it.
 */
import { fromB64u, fromUtf8, obliviousFetch, utf8, verifyOhttpKeys } from '@pacport/core';

/** The vendor's newest registry entry that offers an item API, or null. */
export function itemApiEntry(registry, vendorId, today) {
  return registry?.vendors(today).filter((e) => e.vendor_id === vendorId && e.item_api_url && e.ohttp_config_url)
    .sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1))[0] ?? null;
}

/**
 * @param {{ vendorId: string, registry: any, operatorApi: string, today: string, fetch?: typeof fetch }} o
 * @returns {Promise<{ post: (path: '/pac/v1/items' | '/pac/v1/answers', body: any) => Promise<{ status: number, body: any }> } | null>}
 *   null when the vendor has no item API
 */
export async function openItemApi(o) {
  const entry = itemApiEntry(o.registry, o.vendorId, o.today);
  if (!entry) return null;
  const doFetch = o.fetch ?? fetch;
  const relayUrl = `${o.operatorApi.replace(/\/$/, '')}/relay/${o.vendorId}`;
  const r = await doFetch(`${relayUrl}/keys`, { referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store' });
  if (!r.ok) throw Object.assign(new Error(`http_${r.status}`), { status: r.status });
  const config = verifyOhttpKeys(await r.json(), {
    vendorId: o.vendorId, today: o.today,
    keyFor: (kid) => {
      const v = o.registry.validAt(kid, o.today);
      return v.ok && v.entry.type === 'vendor_key' && v.entry.vendor_id === o.vendorId ? fromB64u(v.entry.public_key) : undefined;
    },
  });
  const origin = new URL(entry.item_api_url).origin;
  return {
    async post(path, body) {
      const res = await obliviousFetch({ relayUrl, config, method: 'POST', url: origin + path, fetch: doFetch,
        headers: [['content-type', 'application/json']], body: utf8(JSON.stringify(body)) });
      let parsed = null;
      try { parsed = JSON.parse(fromUtf8(res.body)); } catch { /* not JSON */ }
      return { status: res.status, body: parsed };
    },
  };
}
