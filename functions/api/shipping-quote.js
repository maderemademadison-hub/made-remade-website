/*
 * POST /api/shipping-quote   (Cloudflare Pages Function)
 * Body: { "zip": "90210", "items": [{ "id": "etsy-123", "qty": 1 }], "street": "", "city": "", "state": "" }
 * Returns: { "amount": 7.85, "service": "USPS Ground Advantage", "days": 3, "free": false }
 *
 * Orders at or over shipping.freeOver (data/etsy-sync-settings.json) ship free.
 * Under it, the rate comes from Shippo (https://goshippo.com) by package weight and the buyer's ZIP,
 * shipping from the "from" address in the settings. Item weights and sizes come from the Etsy
 * listings (data/etsy-listings.json, written by the hourly Etsy sync).
 *
 * Needs the SHIPPO_API_TOKEN variable (Cloudflare Pages > Settings > Variables and secrets, encrypted).
 */
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

async function asset(env, request, path) {
  const url = new URL(path, request.url);
  const res = env.ASSETS ? await env.ASSETS.fetch(url) : await fetch(url);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

export async function onRequestPost({ request, env, waitUntil }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Send JSON.' }, 400); }
  const zip = String(body.zip || '').trim().slice(0, 5);
  if (!/^\d{5}$/.test(zip)) return json({ error: 'Enter a 5-digit U.S. ZIP code.' }, 400);
  const wanted = (Array.isArray(body.items) ? body.items : []).slice(0, 50)
    .map(i => ({ id: String(i.id || ''), qty: Math.max(1, Math.min(20, parseInt(i.qty, 10) || 1)) }));
  if (!wanted.length) return json({ error: 'The cart is empty.' }, 400);

  const [settings, listings] = await Promise.all([
    asset(env, request, '/data/etsy-sync-settings.json'),
    asset(env, request, '/data/etsy-listings.json').catch(() => ({ items: [] }))
  ]);
  const ship = settings.shipping || {};
  const byId = new Map((listings.items || []).map(i => [i.id, i]));
  const lines = wanted.map(w => ({ ...w, item: byId.get(w.id) }));
  if (lines.some(l => l.item && l.item.shipping === 'pickup')) return json({ error: 'A piece in your cart is local pickup only.' }, 400);

  const subtotal = lines.reduce((s, l) => s + (l.item ? l.item.price * l.qty : 0), 0);
  if (ship.freeOver != null && subtotal >= ship.freeOver) return json({ amount: 0, service: 'Free shipping', free: true });

  // Package: item weights plus packing materials. The box fits the largest piece with 1" of padding
  // on each side; more pieces stack on top. Pieces with no size on Etsy count as the default box.
  const defWeight = ship.defaultItemWeightOz || 32;
  const weightOz = lines.reduce((s, l) => s + (l.item?.weightOz || defWeight) * l.qty, 0) + (ship.packagingWeightOz || 8);
  const defBox = [...(ship.defaultBoxInches || [12, 10, 6])].sort((a, b) => b - a);
  let box = null;
  for (const l of lines) {
    const d = l.item?.dims ? [...l.item.dims].sort((a, b) => b - a).map(x => x + 2) : defBox;
    for (let n = 0; n < l.qty; n++) box = box ? [Math.max(box[0], d[0]), Math.max(box[1], d[1]), box[2] + d[2] - (l.item?.dims ? 2 : 0)] : [...d];
  }
  box = box.map(x => Math.ceil(x));

  if (!env.SHIPPO_API_TOKEN) return json({ error: 'Shipping quotes are not set up yet.' }, 503);

  // Same ZIP and package within 6 hours: reuse the answer.
  const cacheKey = new Request(`https://quote.cache/${zip}/${Math.ceil(weightOz)}/${box.join('x')}`);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const hit = cache && await cache.match(cacheKey);
  if (hit) return json(await hit.json());

  const from = ship.from || {};
  const to = { zip, country: 'US' };
  for (const k of ['street', 'city', 'state']) if (body[k]) to[k === 'street' ? 'street1' : k] = String(body[k]).slice(0, 80);
  const res = await fetch('https://api.goshippo.com/shipments/', {
    method: 'POST',
    headers: { Authorization: `ShippoToken ${env.SHIPPO_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address_from: from,
      address_to: to,
      parcels: [{ length: String(box[0]), width: String(box[1]), height: String(box[2]), distance_unit: 'in', weight: weightOz.toFixed(1), mass_unit: 'oz' }],
      async: false
    })
  });
  if (!res.ok) return json({ error: 'Could not get a shipping rate.' }, 502);
  const shipment = await res.json();
  const rates = (shipment.rates || []).filter(r => r.currency === 'USD' && !isNaN(parseFloat(r.amount)));
  if (!rates.length) return json({ error: 'No shipping rates for that ZIP code.' }, 502);

  const preferred = ship.preferredServices || [];
  const pick = rates.filter(r => preferred.includes(r.servicelevel?.token));
  const best = (pick.length ? pick : rates).sort((a, b) => parseFloat(a.amount) - parseFloat(b.amount))[0];
  const answer = {
    amount: Math.round(parseFloat(best.amount) * 100) / 100,
    service: [best.provider, best.servicelevel?.name].filter(Boolean).join(' '),
    days: best.estimated_days ?? null,
    free: false
  };
  if (cache) {
    const put = cache.put(cacheKey, new Response(JSON.stringify(answer), { headers: { 'cache-control': 'max-age=21600' } }));
    waitUntil ? waitUntil(put) : await put;
  }
  return json(answer);
}

export const onRequestGet = () => json({ error: 'Use POST.' }, 405);
