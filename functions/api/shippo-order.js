/*
 * POST /api/shippo-order   (Cloudflare Pages Function)
 * Called by the cart when a customer places an order to be shipped. Creates a matching order in
 * the Shippo dashboard (Orders) with the customer's address, the items and the package weight, so
 * the label can be bought there in one click once payment arrives. No label is bought here.
 *
 * Body: { order, name, email, phone, street, city, state, zip, payment,
 *         items: [{ id, qty, name, price }], shipping, shippingService, tax }
 * Needs the SHIPPO_API_TOKEN variable, like /api/shipping-quote.
 */
import { json, loadCart, packageFor } from '../../lib/shipping.js';

const clean = (v, n = 80) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = v => (Number.isFinite(+v) && +v >= 0 ? Math.round(+v * 100) / 100 : 0);

export async function onRequestPost({ request, env }) {
  if (!env.SHIPPO_API_TOKEN) return json({ error: 'Shippo is not set up.' }, 503);
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Send JSON.' }, 400); }
  const order = clean(b.order, 20);
  const to = {
    name: clean(b.name), street1: clean(b.street, 120), city: clean(b.city), state: clean(b.state, 30),
    zip: clean(b.zip, 10), country: 'US', email: clean(b.email, 120), phone: clean(b.phone, 30)
  };
  if (!/^MR-[A-Z0-9]{4,10}$/.test(order)) return json({ error: 'Bad order number.' }, 400);
  if (!to.name || !to.street1 || !to.city || !to.state || !/^\d{5}(-\d{4})?$/.test(to.zip)) return json({ error: 'Incomplete address.' }, 400);

  const { ship, lines } = await loadCart(env, request, b.items);
  if (!lines.length) return json({ error: 'The cart is empty.' }, 400);
  const sent = new Map((Array.isArray(b.items) ? b.items : []).map(i => [String(i.id || ''), i]));
  const { weightOz, box } = packageFor(lines, ship);

  const lineItems = lines.map(l => {
    const c = sent.get(l.id) || {};
    const price = l.item ? l.item.price : num(c.price);
    const li = {
      title: clean(l.item ? l.item.title : c.name || l.id, 200),
      sku: l.item ? String(l.item.listingId) : clean(l.id, 40),
      quantity: l.qty,
      total_price: (price * l.qty).toFixed(2),
      currency: 'USD'
    };
    if (l.item?.weightOz) { li.weight = String(l.item.weightOz); li.weight_unit = 'oz'; }
    return li;
  });
  const subtotal = lineItems.reduce((s, li) => s + +li.total_price, 0);
  const shipping = num(b.shipping), tax = num(b.tax);

  const res = await fetch('https://api.goshippo.com/orders/', {
    method: 'POST',
    headers: { Authorization: `ShippoToken ${env.SHIPPO_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      order_number: order,
      order_status: 'PAID',
      placed_at: new Date().toISOString(),
      to_address: to,
      from_address: ship.from,
      line_items: lineItems,
      weight: weightOz.toFixed(1),
      weight_unit: 'oz',
      shipping_cost: shipping.toFixed(2),
      shipping_cost_currency: 'USD',
      shipping_method: clean(b.shippingService || (shipping ? 'USPS Ground Advantage' : 'Free shipping'), 60),
      subtotal_price: subtotal.toFixed(2),
      total_tax: tax.toFixed(2),
      total_price: (subtotal + shipping + tax).toFixed(2),
      currency: 'USD',
      notes: clean(`Website order. Payment: ${clean(b.payment, 20) || 'unknown'} (confirm it arrived before buying the label). Box: ${box.join(' x ')} in.`, 500)
    })
  });
  if (!res.ok) {
    console.log('Shippo order failed', res.status, (await res.text()).slice(0, 300));
    return json({ error: 'Could not create the Shippo order.' }, 502);
  }
  const o = await res.json();
  return json({ ok: true, shippoOrder: o.object_id || null });
}

export const onRequestGet = () => json({ error: 'Use POST.' }, 405);
