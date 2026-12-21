#!/usr/bin/env node
/*
 * Made + Remade: sync the website shop with the Etsy shop.
 *
 * Reads the shop's active listings and sections from the Etsy Open API v3 and rewrites
 * the parts of the site between ETSY-...:START / ETSY-...:END markers:
 *   shop.html   ETSY-NAV, ETSY-SECTIONS, ETSY-LD   (sidebar, product grids, structured data)
 *   index.html  ETSY-NEW                           (newest arrivals on the home page)
 *   llms.txt    ETSY-LLMS                          (listing summary for AI assistants)
 *   data/etsy-listings.json                        (used by the cart to drop sold items)
 *
 * Sold, expired or deactivated listings are no longer "active", so they disappear.
 * Runs hourly from .github/workflows/sync-etsy.yml. No npm packages needed (Node 18+).
 *
 *   ETSY_API_KEY   required. Your Etsy app's keystring and shared secret as "keystring:secret".
 *   ETSY_API_BASE  optional, for testing.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = JSON.parse(await readFile(join(ROOT, 'data/etsy-sync-settings.json'), 'utf8'));
const SITE = SETTINGS.siteUrl.replace(/\/$/, '');
const API = (process.env.ETSY_API_BASE || 'https://openapi.etsy.com/v3/application').replace(/\/$/, '');
const KEY = (process.env.ETSY_API_KEY || '').trim();

if (!KEY) {
  console.log('ETSY_API_KEY is not set, so there is nothing to sync yet. See README.md, "Etsy sync".');
  process.exit(0);
}

/* ---------------- Etsy API ---------------- */
async function etsy(path) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API + path, { headers: { 'x-api-key': KEY, accept: 'application/json' } });
    if (res.ok) return res.json();
    const body = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise(r => setTimeout(r, attempt * 2000));
      continue;
    }
    throw new Error(`Etsy API ${res.status} on ${path}: ${body.slice(0, 300)}`);
  }
}

async function getShopId() {
  if (SETTINGS.shopId) return SETTINGS.shopId;
  const r = await etsy(`/shops?shop_name=${encodeURIComponent(SETTINGS.shopName)}`);
  const shop = (r.results || []).find(s => s.shop_name.toLowerCase() === SETTINGS.shopName.toLowerCase()) || (r.results || [])[0];
  if (!shop) throw new Error(`No Etsy shop named ${SETTINGS.shopName}`);
  return shop.shop_id;
}

// Etsy caps paging for app-key (non-OAuth) requests at the first 100 results, so a shop
// with more listings is read through several differently sorted views of 100, then section
// by section, until every active listing has been seen.
async function getActiveListings(shopId, sections) {
  const found = new Map();
  const add = r => { for (const l of r.results || []) if (!l.state || l.state === 'active') found.set(l.listing_id, l); };
  const first = await etsy(`/shops/${shopId}/listings/active?limit=100&sort_on=created&sort_order=desc`);
  add(first);
  const total = first.count || found.size;

  const views = [];
  for (const sort_on of ['created', 'price', 'updated'])
    for (const sort_order of ['asc', 'desc'])
      views.push(`/shops/${shopId}/listings/active?limit=100&sort_on=${sort_on}&sort_order=${sort_order}`);
  for (const s of sections)
    for (const sort_order of ['desc', 'asc'])
      for (const sort_on of ['created', 'price'])
        views.push(`/shops/${shopId}/shop-sections/listings?shop_section_ids=${s.shop_section_id}&limit=100&sort_on=${sort_on}&sort_order=${sort_order}`);

  for (const path of views) {
    if (found.size >= total) break;
    try { add(await etsy(path)); } catch (e) { console.warn('skipped a view:', e.message.slice(0, 160)); }
  }
  if (found.size < total) {
    console.warn(`::warning::Found ${found.size} of ${total} active Etsy listings. The rest will not show on the website until Etsy allows reading them.`);
  }
  const all = [...found.values()];
  // The shop listing endpoint has no images, so fetch them in batches of 100.
  const images = new Map();
  for (let i = 0; i < all.length; i += 100) {
    const ids = all.slice(i, i + 100).map(l => l.listing_id).join(',');
    const r = await etsy(`/listings/batch?listing_ids=${ids}&includes=Images`);
    for (const l of r.results || []) images.set(l.listing_id, l.images || []);
  }
  return all.map(l => ({ ...l, images: images.get(l.listing_id) || [] }));
}

/* ---------------- helpers ---------------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s = '') {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
function esc(s = '') {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function slug(s) {
  return decode(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
}
function summary(desc, max = 170) {
  const text = decode(desc).replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, '') + '…';
}
function money(n) { return '$' + (Number.isInteger(n) ? n.toString() : n.toFixed(2)); }

function toItem(l, sectionsById) {
  const img = [...l.images].sort((a, b) => (a.rank || 0) - (b.rank || 0))[0] || {};
  const price = l.price ? l.price.amount / l.price.divisor : 0;
  const section = sectionsById.get(l.shop_section_id);
  const title = decode(l.title).trim();
  const pickup = (SETTINGS.pickupOnlySections || []).some(n => section && n.toLowerCase() === decode(section.title).toLowerCase());
  return {
    id: 'etsy-' + l.listing_id,
    listingId: l.listing_id,
    title,
    description: summary(l.description),
    price,
    currency: l.price ? l.price.currency_code : 'USD',
    quantity: l.quantity || 1,
    image: img.url_570xN || img.url_fullxfull || '',
    imageAlt: decode(img.alt_text || '') || title,
    etsyUrl: (l.url || `https://www.etsy.com/listing/${l.listing_id}`).split('?')[0],
    sectionId: section ? section.shop_section_id : 0,
    created: l.original_creation_timestamp || l.created_timestamp || 0,
    shipping: pickup ? 'pickup' : String(SETTINGS.defaultShipping)
  };
}

/* ---------------- HTML ---------------- */
function card(it, indent = '            ') {
  const img = it.image
    ? `<img src="${esc(it.image)}" alt="${esc(it.imageAlt)}" loading="lazy" width="570" height="570">`
    : '<div class="ph">Photo on Etsy</div>';
  return `${indent}<article class="product" id="item-${it.id}">
${indent}  ${img}
${indent}  <div class="product-body">
${indent}    <h3>${esc(it.title)}</h3>
${indent}    <p class="desc">${esc(it.description)}</p>
${indent}    <div class="actions">
${indent}      <span class="price">${money(it.price)}</span>
${indent}      <button class="btn btn-small add-to-cart" data-id="${it.id}" data-name="${esc(it.title)}" data-price="${it.price}" data-image="${esc(it.image)}" data-shipping="${it.shipping}" data-max="${Math.max(1, it.quantity)}">Add to cart</button>
${indent}    </div>
${indent}    <a class="small etsy-link" href="${esc(it.etsyUrl)}" target="_blank" rel="noopener">View on Etsy</a>
${indent}  </div>
${indent}</article>`;
}

function productLd(it, sectionName) {
  return {
    '@type': 'Product',
    '@id': `${SITE}/shop.html#item-${it.id}`,
    name: it.title,
    description: it.description,
    image: it.image || undefined,
    sku: String(it.listingId),
    category: sectionName,
    itemCondition: 'https://schema.org/UsedCondition',
    url: `${SITE}/shop.html#item-${it.id}`,
    sameAs: it.etsyUrl,
    brand: { '@id': `${SITE}/#business` },
    offers: {
      '@type': 'Offer',
      price: it.price.toFixed(2),
      priceCurrency: it.currency,
      availability: 'https://schema.org/InStock',
      url: `${SITE}/shop.html#item-${it.id}`,
      seller: { '@id': `${SITE}/#business` }
    }
  };
}

function replaceBetween(text, name, content, file) {
  const re = new RegExp(`(<!-- ${name}:START[^>]*-->\\n)[\\s\\S]*?(\\n?[ \\t]*<!-- ${name}:END -->)`);
  if (!re.test(text)) throw new Error(`Marker ${name} not found in ${file}`);
  return text.replace(re, (_, a, b) => a + content + b);
}

async function update(file, edits) {
  const path = join(ROOT, file);
  const before = await readFile(path, 'utf8');
  let after = before;
  for (const [name, content] of edits) after = replaceBetween(after, name, content, file);
  if (after !== before) { await writeFile(path, after); console.log('updated', file); }
  return after !== before;
}

/* ---------------- main ---------------- */
const shopId = await getShopId();
const sectionsRaw = (await etsy(`/shops/${shopId}/sections`)).results || [];
const sectionsById = new Map(sectionsRaw.map(s => [s.shop_section_id, s]));
const listings = await getActiveListings(shopId, sectionsRaw);
const items = listings.filter(l => l.state === undefined || l.state === 'active').map(l => toItem(l, sectionsById));

// Safety net: never wipe the shop because of a bad API response.
const jsonPath = join(ROOT, 'data/etsy-listings.json');
let previous = { items: [] };
try { previous = JSON.parse(await readFile(jsonPath, 'utf8')); } catch {}
if (items.length === 0 && previous.items.length > 0 && !process.env.ETSY_ALLOW_EMPTY) {
  throw new Error('Etsy returned 0 active listings. Refusing to empty the shop; set ETSY_ALLOW_EMPTY=1 if that is correct.');
}

// Group into sections in Etsy's order; hide empty sections like Etsy does.
const groups = [...sectionsRaw]
  .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
  .map(s => ({ id: s.shop_section_id, name: decode(s.title), slug: slug(s.title), items: [] }));
const other = { id: 0, name: 'More Finds', slug: 'more-finds', items: [] };
const byId = new Map(groups.map(g => [g.id, g]));
for (const it of items) (byId.get(it.sectionId) || other).items.push(it);
const visible = [...groups, other].filter(g => g.items.length);
for (const g of visible) g.items.sort((a, b) => b.created - a.created);

const nav = [`            <li><a href="#top" class="active">All items <span class="count">${items.length}</span></a></li>`]
  .concat(visible.map(g => `            <li><a href="#${g.slug}">${esc(g.name)} <span class="count">${g.items.length}</span></a></li>`))
  .join('\n');

const sectionsHtml = visible.map(g => `          <section class="shop-section" id="${g.slug}" aria-labelledby="h-${g.slug}">
            <div class="shop-section-head"><h2 id="h-${g.slug}">${esc(g.name)}</h2></div>
            <div class="product-grid">
${g.items.map(it => card(it)).join('\n')}
            </div>
          </section>`).join('\n\n') || '          <p class="muted">New finds are on their way. Check back soon or visit our Etsy shop.</p>';

const ld = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'CollectionPage',
  name: 'Shop Made + Remade',
  url: `${SITE}/shop.html`,
  hasPart: visible.map(g => ({
    '@type': 'ItemList',
    name: g.name,
    url: `${SITE}/shop.html#${g.slug}`,
    numberOfItems: g.items.length,
    itemListElement: g.items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, item: productLd(it, g.name) }))
  }))
}, null, 2);

const newest = [...items].sort((a, b) => b.created - a.created).slice(0, SETTINGS.newArrivalsCount || 6);
const llms = items.length
  ? visible.map(g => `### ${g.name}\n` + g.items.map(it =>
      `- [${it.title}](${SITE}/shop.html#item-${it.id}): ${money(it.price)}. ${it.description} (Also on Etsy: ${it.etsyUrl})`).join('\n')).join('\n\n')
  : `See the shop: ${SITE}/shop.html`;

let changed = false;
changed = await update('shop.html', [
  ['ETSY-NAV', nav],
  ['ETSY-SECTIONS', sectionsHtml],
  ['ETSY-LD', `  <script type="application/ld+json">\n${ld}\n  </script>`]
]) || changed;
// Home page "Shop by section" tiles: the biggest Etsy sections, shown in Etsy's order.
const tiles = visible.filter(g => g.id !== 0)
  .sort((a, b) => b.items.length - a.items.length).slice(0, SETTINGS.homeSectionTiles || 8)
  .sort((a, b) => groups.indexOf(a) - groups.indexOf(b))
  .map(g => `          <a class="tile" href="shop.html#${g.slug}"><h3>${esc(g.name)}</h3><p>${g.items.length} ${g.items.length === 1 ? 'piece' : 'pieces'}</p></a>`)
  .join('\n');
changed = await update('index.html', [
  ['ETSY-NEW', newest.map(it => card(it, '          ')).join('\n')],
  ...(tiles ? [['ETSY-TILES', tiles]] : [])
]) || changed;
changed = await update('llms.txt', [['ETSY-LLMS', llms]]) || changed;

const data = { items: items.map(({ id, listingId, title, price, etsyUrl }) => ({ id, listingId, title, price, etsyUrl })) };
const json = JSON.stringify(data, null, 2) + '\n';
let oldJson = '';
try { oldJson = await readFile(jsonPath, 'utf8'); } catch {}
if (json !== oldJson) { await mkdir(dirname(jsonPath), { recursive: true }); await writeFile(jsonPath, json); changed = true; console.log('updated data/etsy-listings.json'); }

console.log(`${items.length} active listings in ${visible.length} sections. ${changed ? 'Site updated.' : 'No changes.'}`);
