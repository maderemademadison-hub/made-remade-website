// Shared by the Cloudflare Pages Functions in functions/api/ (shipping quotes and Shippo orders).
// Contains no secrets: the Shippo token comes from the SHIPPO_API_TOKEN variable at run time.

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

async function asset(env, request, path) {
  const url = new URL(path, request.url);
  const res = env.ASSETS ? await env.ASSETS.fetch(url) : await fetch(url);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

// Reads the settings and live listings, and matches the cart lines to listings.
export async function loadCart(env, request, rawItems) {
  const wanted = (Array.isArray(rawItems) ? rawItems : []).slice(0, 50)
    .map(i => ({ id: String(i.id || ''), qty: Math.max(1, Math.min(20, parseInt(i.qty, 10) || 1)) }));
  const [settings, listings] = await Promise.all([
    asset(env, request, '/data/etsy-sync-settings.json'),
    asset(env, request, '/data/etsy-listings.json').catch(() => ({ items: [] }))
  ]);
  const byId = new Map((listings.items || []).map(i => [i.id, i]));
  const lines = wanted.map(w => ({ ...w, item: byId.get(w.id) }));
  return { settings, ship: settings.shipping || {}, lines };
}

// Package: item weights plus packing materials. The box fits the largest piece with 1" of padding
// on each side; more pieces stack on top. Pieces with no size on Etsy count as the default box.
export function packageFor(lines, ship) {
  const defWeight = ship.defaultItemWeightOz || 32;
  const weightOz = lines.reduce((s, l) => s + (l.item?.weightOz || defWeight) * l.qty, 0) + (ship.packagingWeightOz || 8);
  const defBox = [...(ship.defaultBoxInches || [12, 10, 6])].sort((a, b) => b - a);
  let box = null;
  for (const l of lines) {
    const d = l.item?.dims ? [...l.item.dims].sort((a, b) => b - a).map(x => x + 2) : defBox;
    for (let n = 0; n < l.qty; n++) box = box ? [Math.max(box[0], d[0]), Math.max(box[1], d[1]), box[2] + d[2] - (l.item?.dims ? 2 : 0)] : [...d];
  }
  return { weightOz, box: (box || defBox).map(x => Math.ceil(x)) };
}
