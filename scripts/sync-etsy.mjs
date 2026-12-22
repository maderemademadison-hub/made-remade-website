#!/usr/bin/env node
/*
 * Made + Remade: build the website shop from the Etsy shop.
 *
 * Reads active listings, sections, the shop profile and recent reviews from the Etsy Open API v3
 * and writes:
 *   item/<id>-<slug>.html        one page per listing (photos, details, tags, structured data)
 *   collections/<slug>.html      one page per Etsy section
 *   shop.html                    ETSY-NAV, ETSY-SECTIONS, ETSY-LD (section previews)
 *   index.html                   ETSY-TILES, ETSY-NEW, ETSY-REVIEWS
 *   llms.txt                     ETSY-LLMS (listing summary for AI assistants)
 *   sitemap.xml                  every page, with product images
 *   feeds/google-products.xml    product feed for Google Merchant Center, Pinterest and Meta
 *   data/etsy-listings.json      used by the cart (sold items, weights for shipping quotes)
 *
 * Sold or deactivated listings are no longer "active": their pages are removed.
 * Runs hourly from .github/workflows/sync-etsy.yml. No npm packages needed (Node 18+).
 *
 *   ETSY_API_KEY    required: "keystring:shared_secret"
 *   ETSY_API_BASE   optional, for testing
 *   INDEXNOW_OUT    optional: file to write the list of changed page URLs to
 */
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = JSON.parse(await readFile(join(ROOT, 'data/etsy-sync-settings.json'), 'utf8'));
const SITE = SETTINGS.siteUrl.replace(/\/$/, '');
const SHIP = SETTINGS.shipping || {};
const FREE_OVER = SHIP.freeOver ?? 35;
const API = (process.env.ETSY_API_BASE || 'https://openapi.etsy.com/v3/application').replace(/\/$/, '');
const KEY = (process.env.ETSY_API_KEY || '').trim();
const BUSINESS = { '@id': `${SITE}/#business` };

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

async function getShop() {
  const r = await etsy(`/shops?shop_name=${encodeURIComponent(SETTINGS.shopName)}`);
  const shop = (r.results || []).find(s => s.shop_name.toLowerCase() === SETTINGS.shopName.toLowerCase()) || (r.results || [])[0];
  if (!shop) throw new Error(`No Etsy shop named ${SETTINGS.shopName}`);
  return shop;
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
function xml(s = '') { return esc(String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')); }
function slug(s, words = 0) {
  let t = decode(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (words) t = t.split('-').slice(0, words).join('-');
  return t || 'item';
}
function summary(desc, max = 170) {
  const text = decode(desc).replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, '') + '…';
}
function money(n) { return '$' + (Number.isInteger(n) ? n.toString() : n.toFixed(2)); }
function titleCase(s) { return s.replace(/\b\w/g, c => c.toUpperCase()); }
function paragraphs(text) {
  return decode(text).trim().split(/\n\s*\n/).map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('\n');
}

const ERA = {
  made_to_order: 'Made to order', '2020_2025': '2020s', '2020_2026': '2020s', '2010_2019': '2010s', '2006_2009': '2000s',
  '2000_2005': '2000s', before_2006: 'Before 2006', '1990s': '1990s', '1980s': '1980s', '1970s': '1970s', '1960s': '1960s',
  '1950s': '1950s', '1940s': '1940s', '1930s': '1930s', '1920s': '1920s', '1910s': '1910s', '1900s': '1900s',
  '1800s': '1800s', '1700s': '1700s', before_1700: 'Before 1700'
};
const OZ = { oz: 1, lb: 16, g: 0.035274, kg: 35.274 };
const INCH = { in: 1, ft: 12, yd: 36, mm: 0.03937, cm: 0.3937, m: 39.37 };

function toItem(l, sectionsById) {
  const imgs = [...l.images].sort((a, b) => (a.rank || 0) - (b.rank || 0));
  const price = l.price ? l.price.amount / l.price.divisor : 0;
  const section = sectionsById.get(l.shop_section_id);
  const sectionName = section ? decode(section.title) : 'More Finds';
  const title = decode(l.title).trim();
  const pickup = (SETTINGS.pickupOnlySections || []).some(n => n.toLowerCase() === sectionName.toLowerCase());
  const weightOz = l.item_weight && OZ[l.item_weight_unit] ? Math.round(l.item_weight * OZ[l.item_weight_unit] * 10) / 10 : null;
  const u = INCH[l.item_dimensions_unit];
  const dims = u && l.item_length && l.item_width && l.item_height
    ? [l.item_length, l.item_width, l.item_height].map(d => Math.round(d * u * 10) / 10) : null;
  const id = l.listing_id;
  return {
    id: 'etsy-' + id,
    listingId: id,
    title,
    description: summary(l.description),
    longDescription: summary(l.description, 300),
    fullDescription: l.description || '',
    price,
    currency: l.price ? l.price.currency_code : 'USD',
    quantity: l.quantity || 1,
    images: imgs.map(i => ({ src: i.url_570xN || i.url_fullxfull, full: i.url_fullxfull || i.url_570xN, alt: decode(i.alt_text || '') || title })).filter(i => i.src),
    etsyUrl: (l.url || `https://www.etsy.com/listing/${id}`).split('?')[0],
    sectionId: section ? section.shop_section_id : 0,
    sectionName,
    tags: [...new Set((l.tags || []).map(t => decode(t).trim()).filter(Boolean))],
    materials: [...new Set((l.materials || []).map(t => decode(t).trim()).filter(Boolean))],
    era: ERA[l.when_made] || '',
    weightOz,
    dims,
    created: l.original_creation_timestamp || l.created_timestamp || 0,
    updated: l.last_modified_timestamp || l.updated_timestamp || l.created_timestamp || 0,
    shipping: pickup ? 'pickup' : 'calc',
    path: `/item/${id}-${slug(title, 8)}`
  };
}

/* ---------------- page chrome (taken from about.html so branding changes carry over) ---------------- */
const TEMPLATE = await readFile(join(ROOT, 'about.html'), 'utf8');
const HEAD_ASSETS = TEMPLATE.slice(TEMPLATE.indexOf('  <link rel="icon"'), TEMPLATE.indexOf('<link rel="stylesheet" href="/css/style.css">') + '<link rel="stylesheet" href="/css/style.css">'.length);
const BODY_TOP = TEMPLATE.slice(TEMPLATE.indexOf('<body>'), TEMPLATE.indexOf('<main id="main">') + '<main id="main">'.length)
  .replace(/ aria-current="page"/g, '')
  .replace('<a href="/shop">Shop</a>', '<a href="/shop" aria-current="page">Shop</a>');
const BODY_END = TEMPLATE.slice(TEMPLATE.indexOf('</main>'));

function page({ path, title, description, image, type = 'website', ld, body, extraMeta = '' }) {
  const url = SITE + path;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${url}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta property="og:site_name" content="Made + Remade">
  <meta property="og:type" content="${type}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${esc(image || SITE + '/images/brand/og-image.jpg')}">
  <meta name="twitter:card" content="summary_large_image">
${extraMeta}  <link rel="alternate" type="text/plain" title="Site summary for AI assistants" href="/llms.txt">
${HEAD_ASSETS}
  <script type="application/ld+json">
${JSON.stringify({ '@context': 'https://schema.org', '@graph': ld }, null, 2)}
  </script>
</head>
${BODY_TOP}
${body}
${BODY_END}`;
}

function crumbs(list) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + path }))
  };
}
function crumbsHtml(list) {
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${list.map(([name, path], i) =>
    i === list.length - 1 ? `<li aria-current="page">${esc(name)}</li>` : `<li><a href="${path}">${esc(name)}</a></li>`).join('')}</ol></nav>`;
}

/* ---------------- shared pieces ---------------- */
const RETURN_POLICY = SETTINGS.returnPolicyDays ? {
  '@type': 'MerchantReturnPolicy',
  applicableCountry: 'US',
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: SETTINGS.returnPolicyDays,
  returnMethod: 'https://schema.org/ReturnByMail'
} : null;

function offer(it) {
  const o = {
    '@type': 'Offer',
    price: it.price.toFixed(2),
    priceCurrency: it.currency,
    availability: 'https://schema.org/InStock',
    itemCondition: 'https://schema.org/UsedCondition',
    url: SITE + it.path,
    seller: BUSINESS
  };
  if (it.shipping !== 'pickup' && it.price >= FREE_OVER) {
    o.shippingDetails = {
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: '0', currency: 'USD' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' },
      shippingOrigin: { '@type': 'DefinedRegion', addressCountry: 'US', postalCode: SHIP.from?.zip }
    };
  }
  if (RETURN_POLICY) o.hasMerchantReturnPolicy = RETURN_POLICY;
  return o;
}

function productLd(it) {
  const p = {
    '@type': 'Product',
    '@id': `${SITE}${it.path}#product`,
    name: it.title,
    description: summary(it.fullDescription, 5000),
    image: it.images.map(i => i.full),
    sku: String(it.listingId),
    url: SITE + it.path,
    category: it.sectionName,
    itemCondition: 'https://schema.org/UsedCondition',
    sameAs: it.etsyUrl,
    offers: offer(it)
  };
  if (it.tags.length) p.keywords = it.tags.join(', ');
  if (it.materials.length) p.material = it.materials.join(', ');
  const props = [];
  if (it.era) props.push({ '@type': 'PropertyValue', name: 'Era', value: it.era });
  if (it.dims) props.push({ '@type': 'PropertyValue', name: 'Dimensions', value: it.dims.join(' × ') + ' in' });
  if (props.length) p.additionalProperty = props;
  if (it.weightOz) p.weight = { '@type': 'QuantitativeValue', value: it.weightOz, unitCode: 'ONZ' };
  return p;
}

function card(it, indent = '            ') {
  const img = it.images[0]
    ? `<img src="${esc(it.images[0].src)}" alt="${esc(it.images[0].alt)}" loading="lazy" width="570" height="570">`
    : '<div class="ph">Photo on Etsy</div>';
  return `${indent}<article class="product" id="item-${it.id}">
${indent}  <a class="product-link" href="${it.path}">${img}</a>
${indent}  <div class="product-body">
${indent}    <h3><a href="${it.path}">${esc(it.title)}</a></h3>
${indent}    <p class="desc">${esc(it.description)}</p>
${indent}    <div class="actions">
${indent}      <span class="price">${money(it.price)}</span>
${indent}      ${buyButton(it, 'btn-small')}
${indent}    </div>
${indent}  </div>
${indent}</article>`;
}

function buyButton(it, cls = '') {
  return `<button class="btn ${cls} add-to-cart" data-id="${it.id}" data-name="${esc(it.title)}" data-price="${it.price}" data-image="${esc(it.images[0]?.src || '')}" data-shipping="${it.shipping}"${it.weightOz ? ` data-weight="${it.weightOz}"` : ''} data-max="${Math.max(1, it.quantity)}">Add to cart</button>`;
}

const SHIPPING_NOTE = `Free U.S. shipping on orders of $${FREE_OVER} or more. Under $${FREE_OVER}, shipping is calculated at checkout by weight and ZIP code, shipped from Madison, Wisconsin.`;
const RETURNS_NOTE = SETTINGS.returnPolicyDays ? `Returns accepted within ${SETTINGS.returnPolicyDays} days of delivery.` : '';

/* ---------------- main ---------------- */
const shop = await getShop();
const shopId = shop.shop_id;
const sectionsRaw = (await etsy(`/shops/${shopId}/sections`)).results || [];
const sectionsById = new Map(sectionsRaw.map(s => [s.shop_section_id, s]));
const listings = await getActiveListings(shopId, sectionsRaw);
const items = listings.filter(l => l.state === undefined || l.state === 'active').map(l => toItem(l, sectionsById));
let reviews = [];
try {
  reviews = ((await etsy(`/shops/${shopId}/reviews?limit=50`)).results || [])
    .filter(r => r.rating === 5 && r.review && decode(r.review).trim().length >= 30)
    .sort((a, b) => (b.created_timestamp || b.create_timestamp || 0) - (a.created_timestamp || a.create_timestamp || 0));
} catch (e) { console.warn('reviews skipped:', e.message.slice(0, 160)); }

// Safety net: never wipe the shop because of a bad API response.
const jsonPath = join(ROOT, 'data/etsy-listings.json');
let previous = { items: [] };
try { previous = JSON.parse(await readFile(jsonPath, 'utf8')); } catch {}
if (items.length === 0 && previous.items.length > 0 && !process.env.ETSY_ALLOW_EMPTY) {
  throw new Error('Etsy returned 0 active listings. Refusing to empty the shop; set ETSY_ALLOW_EMPTY=1 if that is correct.');
}

// Sections in Etsy's order; empty sections are hidden, like on Etsy.
const groups = [...sectionsRaw]
  .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
  .map(s => ({ id: s.shop_section_id, name: decode(s.title), slug: slug(s.title), items: [] }));
const other = { id: 0, name: 'More Finds', slug: 'more-finds', items: [] };
const byId = new Map(groups.map(g => [g.id, g]));
for (const it of items) (byId.get(it.sectionId) || other).items.push(it);
const visible = [...groups, other].filter(g => g.items.length);
for (const g of visible) { g.items.sort((a, b) => b.created - a.created); g.path = `/collections/${g.slug}`; }
for (const g of visible) for (const it of g.items) it.collection = g;

function topTags(list, n) {
  const count = new Map();
  for (const it of list) for (const t of it.tags) count.set(t.toLowerCase(), (count.get(t.toLowerCase()) || 0) + 1);
  return [...count.entries()].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
}

/* ---- file writing that only touches what changed ---- */
const changedUrls = new Set();
let changed = false;
async function put(file, content, url) {
  const path = join(ROOT, file);
  let old = null;
  try { old = await readFile(path, 'utf8'); } catch {}
  if (old === content) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  changed = true;
  if (url) changedUrls.add(url);
}
async function prune(dir, keep, urlFor) {
  let files = [];
  try { files = await readdir(join(ROOT, dir)); } catch {}
  for (const f of files) if (f.endsWith('.html') && !keep.has(f)) {
    await unlink(join(ROOT, dir, f));
    changed = true;
    changedUrls.add(urlFor(f));
    console.log('removed', `${dir}/${f}`);
  }
}
function replaceBetween(text, name, content, file) {
  const re = new RegExp(`(<!-- ${name}:START[^>]*-->\\n)[\\s\\S]*?(\\n?[ \\t]*<!-- ${name}:END -->)`);
  if (!re.test(text)) throw new Error(`Marker ${name} not found in ${file}`);
  return text.replace(re, (_, a, b) => a + content + b);
}
async function update(file, edits, url) {
  const before = await readFile(join(ROOT, file), 'utf8');
  let after = before;
  for (const [name, content] of edits) after = replaceBetween(after, name, content, file);
  await put(file, after, url);
}

/* ---- item pages ---- */
const itemFiles = new Set();
for (const it of items) {
  const g = it.collection;
  const related = g.items.filter(x => x !== it).slice(0, 4);
  const details = [
    ['Era', it.era],
    ['Materials', it.materials.join(', ')],
    ['Dimensions', it.dims ? it.dims.join(' × ') + ' in' : ''],
    ['Section', `<a href="${g.path}">${esc(g.name)}</a>`]
  ].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${k === 'Section' ? v : esc(v)}</dd>`).join('');
  const gallery = it.images.slice(0, 8).map((im, i) =>
    `<a href="${esc(im.full)}" target="_blank" rel="noopener"><img src="${esc(im.src)}" alt="${esc(im.alt)}${i ? ` (photo ${i + 1})` : ''}" ${i ? 'loading="lazy" ' : 'fetchpriority="high" '}width="570" height="570"></a>`).join('\n          ');
  const crumbList = [['Home', '/'], ['Shop', '/shop'], [g.name, g.path], [it.title, it.path]];
  const meta = [it.era && `${it.era} vintage`, it.description].filter(Boolean).join('. ');
  const body = `    <div class="container">
      ${crumbsHtml(crumbList)}
    </div>
    <article class="section product-page" style="padding-top:20px">
      <div class="container product-layout">
        <div class="gallery">
          ${gallery || '<div class="ph">Photos on Etsy</div>'}
        </div>
        <div class="product-info">
          <span class="eyebrow">${esc(g.name)}${it.era ? ` <span class="plus">+</span> ${esc(it.era)}` : ''}</span>
          <h1>${esc(it.title)}</h1>
          <p class="price big">${money(it.price)}</p>
          <div class="btn-row">
            ${buyButton(it)}
            <a class="btn btn-outline" href="${esc(it.etsyUrl)}" target="_blank" rel="noopener">Buy on Etsy</a>
          </div>
          <ul class="assurances">
            <li>One of a kind: only ${it.quantity > 1 ? it.quantity : 'one'} available</li>
            <li>${esc(SHIPPING_NOTE)}</li>
            ${RETURNS_NOTE ? `<li>${esc(RETURNS_NOTE)}</li>` : ''}
            <li>Local pickup in Madison, WI available</li>
          </ul>
          ${details ? `<dl class="fotw-meta">${details}</dl>` : ''}
          <div class="product-description">
${paragraphs(it.fullDescription)}
          </div>
          ${it.tags.length ? `<div class="tags"><h2 class="tags-title">Tags</h2><ul>${it.tags.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        </div>
      </div>
    </article>
${related.length ? `    <section class="section section-alt">
      <div class="container">
        <div class="section-head"><span class="eyebrow">More from ${esc(g.name)}</span><h2>You might also like</h2></div>
        <div class="product-grid">
${related.map(r => card(r, '          ')).join('\n')}
        </div>
        <p class="center" style="margin-top:28px"><a class="btn btn-outline" href="${g.path}">Shop all ${esc(g.name)}</a></p>
      </div>
    </section>` : ''}`;
  const html = page({
    path: it.path,
    title: `${it.title.length > 62 ? it.title.slice(0, 60).replace(/\s+\S*$/, '') + '…' : it.title} | Made + Remade`,
    description: summary(meta, 158),
    image: it.images[0]?.full,
    type: 'product',
    extraMeta: `  <meta property="product:price:amount" content="${it.price.toFixed(2)}">\n  <meta property="product:price:currency" content="${it.currency}">\n  <meta property="product:availability" content="in stock">\n  <meta property="product:condition" content="used">\n${it.tags.length ? `  <meta name="keywords" content="${esc(it.tags.join(', '))}">\n` : ''}`,
    ld: [productLd(it), crumbs(crumbList)],
    body
  });
  const file = it.path.slice('/item/'.length) + '.html';
  itemFiles.add(file);
  await put('item/' + file, html, SITE + it.path);
}
await prune('item', itemFiles, f => `${SITE}/item/${f.replace(/\.html$/, '')}`);

/* ---- collection pages ---- */
const collectionFiles = new Set();
for (const g of visible) {
  const tags = topTags(g.items, 14);
  const eras = [...new Set(g.items.map(i => i.era).filter(Boolean))];
  const intro = `Shop ${g.items.length} carefully curated vintage ${g.name.toLowerCase()} ${g.items.length === 1 ? 'piece' : 'pieces'} from Made + Remade in Madison, Wisconsin. Every item is one of a kind${eras.length ? `, with finds from the ${eras.slice(0, 4).join(', ')}` : ''}.`;
  const crumbList = [['Home', '/'], ['Shop', '/shop'], [g.name, g.path]];
  const body = `    <section class="page-hero">
      <div class="container">
        <span class="eyebrow">The Shop</span>
        <h1>${esc(g.name)}</h1>
        <p class="lead">${esc(intro)}</p>
      </div>
    </section>
    <section class="section">
      <div class="container">
        ${crumbsHtml(crumbList)}
        ${tags.length ? `<div class="tags"><h2 class="tags-title">Popular in ${esc(g.name)}</h2><ul>${tags.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        <div class="product-grid">
${g.items.map(it => card(it, '          ')).join('\n')}
        </div>
        <p class="small muted" style="margin-top:28px">${esc(SHIPPING_NOTE)} ${esc(RETURNS_NOTE)}</p>
      </div>
    </section>`;
  const html = page({
    path: g.path,
    title: `Vintage ${g.name} | Made + Remade, Madison WI`,
    description: summary(intro, 158),
    image: g.items[0]?.images[0]?.full,
    ld: [
      {
        '@type': 'CollectionPage', '@id': SITE + g.path, name: `Vintage ${g.name}`, url: SITE + g.path, description: intro,
        isPartOf: { '@id': `${SITE}/#website` },
        mainEntity: {
          '@type': 'ItemList', numberOfItems: g.items.length,
          itemListElement: g.items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + it.path, name: it.title }))
        }
      },
      crumbs(crumbList)
    ],
    body
  });
  collectionFiles.add(g.slug + '.html');
  await put(`collections/${g.slug}.html`, html, SITE + g.path);
}
await prune('collections', collectionFiles, f => `${SITE}/collections/${f.replace(/\.html$/, '')}`);

/* ---- shop page ---- */
const PREVIEW = SETTINGS.shopPreviewPerSection || 8;
const nav = [`            <li><a href="/shop" class="active">All items <span class="count">${items.length}</span></a></li>`]
  .concat(visible.map(g => `            <li><a href="${g.path}">${esc(g.name)} <span class="count">${g.items.length}</span></a></li>`))
  .join('\n');
const sectionsHtml = visible.map(g => `          <section class="shop-section" id="${g.slug}" aria-labelledby="h-${g.slug}">
            <div class="shop-section-head"><h2 id="h-${g.slug}"><a href="${g.path}">${esc(g.name)}</a></h2>${g.items.length > PREVIEW ? `<a class="small" href="${g.path}">See all ${g.items.length} &rarr;</a>` : ''}</div>
            <div class="product-grid">
${g.items.slice(0, PREVIEW).map(it => card(it)).join('\n')}
            </div>
          </section>`).join('\n\n') || '          <p class="muted">New finds are on their way. Check back soon or visit our Etsy shop.</p>';
const shopLd = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'CollectionPage',
  name: 'Shop Made + Remade',
  url: `${SITE}/shop`,
  hasPart: visible.map(g => ({ '@type': 'CollectionPage', name: `Vintage ${g.name}`, url: SITE + g.path, numberOfItems: g.items.length }))
}, null, 2);
await update('shop.html', [
  ['ETSY-NAV', nav],
  ['ETSY-SECTIONS', sectionsHtml],
  ['ETSY-LD', `  <script type="application/ld+json">\n${shopLd}\n  </script>`]
], `${SITE}/shop`);

/* ---- home page ---- */
const newest = [...items].sort((a, b) => b.created - a.created).slice(0, SETTINGS.newArrivalsCount || 6);
const tiles = visible.filter(g => g.id !== 0)
  .sort((a, b) => b.items.length - a.items.length).slice(0, SETTINGS.homeSectionTiles || 8)
  .sort((a, b) => groups.indexOf(a) - groups.indexOf(b))
  .map(g => `          <a class="tile" href="${g.path}"><h3>${esc(g.name)}</h3><p>${g.items.length} ${g.items.length === 1 ? 'piece' : 'pieces'}</p></a>`)
  .join('\n');
const fmtDate = ts => new Date(ts * 1000).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'America/Chicago' });
const rating = shop.review_average ? Math.round(shop.review_average * 100) / 100 : null;
const reviewsHtml = (rating || reviews.length) ? `    <section class="section section-alt" id="reviews">
      <div class="container">
        <div class="section-head">
          <span class="eyebrow">Loved by buyers</span>
          <h2>What Etsy buyers say</h2>
          ${rating ? `<p class="lead"><span class="stars" aria-hidden="true">★★★★★</span> ${rating} out of 5 from ${shop.review_count} Etsy reviews${shop.transaction_sold_count ? ` &middot; ${shop.transaction_sold_count.toLocaleString('en-US')} sales` : ''}</p>` : ''}
        </div>
        <div class="grid grid-3">
${reviews.slice(0, 6).map(r => `          <figure class="review">
            <blockquote>${esc(summary(r.review, 320))}</blockquote>
            <figcaption><span class="stars" aria-label="5 out of 5 stars">★★★★★</span> Etsy buyer, ${fmtDate(r.created_timestamp || r.create_timestamp)}</figcaption>
          </figure>`).join('\n')}
        </div>
        <p class="center" style="margin-top:26px"><a class="btn btn-outline" href="https://www.etsy.com/shop/${encodeURIComponent(SETTINGS.shopName)}#reviews" target="_blank" rel="noopener">Read all reviews on Etsy</a></p>
      </div>
    </section>` : '';
await update('index.html', [
  ['ETSY-NEW', newest.map(it => card(it, '          ')).join('\n')],
  ...(tiles ? [['ETSY-TILES', tiles]] : []),
  ['ETSY-REVIEWS', reviewsHtml]
], `${SITE}/`);

/* ---- llms.txt ---- */
const llms = items.length
  ? [
      rating ? `Etsy shop rating: ${rating} out of 5 from ${shop.review_count} reviews${shop.transaction_sold_count ? `; ${shop.transaction_sold_count} sales` : ''}.` : '',
      `Shipping: ${SHIPPING_NOTE} ${RETURNS_NOTE}`,
      `${items.length} items for sale. Each has its own page.`,
      ...visible.map(g => `### ${g.name} (${g.items.length}) ${SITE}${g.path}\n` + g.items.map(it =>
        `- [${it.title}](${SITE}${it.path}): ${money(it.price)}${it.era ? `, ${it.era}` : ''}. ${it.description}${it.tags.length ? ` Tags: ${it.tags.join(', ')}.` : ''}`).join('\n'))
    ].filter(Boolean).join('\n\n')
  : `See the shop: ${SITE}/shop`;
await update('llms.txt', [['ETSY-LLMS', llms]], `${SITE}/llms.txt`);

/* ---- sitemap ---- */
const STATIC = [['/', 'weekly', '1.0'], ['/shop', 'daily', '0.9'], ['/find-of-the-week', 'weekly', '0.8'], ['/events', 'weekly', '0.8'],
  ['/retreat', 'monthly', '0.7'], ['/about', 'monthly', '0.7'], ['/contact', 'yearly', '0.5']];
const iso = ts => new Date(ts * 1000).toISOString().slice(0, 10);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${STATIC.map(([p, f, pr]) => `  <url><loc>${SITE}${p}</loc><changefreq>${f}</changefreq><priority>${pr}</priority></url>`).join('\n')}
${visible.map(g => `  <url><loc>${SITE}${g.path}</loc><lastmod>${iso(Math.max(...g.items.map(i => i.updated)))}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`).join('\n')}
${items.map(it => `  <url><loc>${SITE}${it.path}</loc><lastmod>${iso(it.updated)}</lastmod><priority>0.6</priority>${it.images.slice(0, 5).map(im => `<image:image><image:loc>${xml(im.full)}</image:loc></image:image>`).join('')}</url>`).join('\n')}
</urlset>
`;
await put('sitemap.xml', sitemap);

/* ---- product feed (Google Merchant Center, Pinterest catalogs, Meta catalogs) ---- */
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>Made + Remade: carefully curated vintage</title>
<link>${SITE}/shop</link>
<description>One-of-a-kind vintage from Made + Remade in Madison, Wisconsin.</description>
${items.map(it => `<item>
<g:id>${it.listingId}</g:id>
<g:title>${xml(it.title.slice(0, 150))}</g:title>
<g:description>${xml(summary(it.fullDescription, 4900))}</g:description>
<g:link>${SITE}${it.path}</g:link>
${it.images[0] ? `<g:image_link>${xml(it.images[0].full)}</g:image_link>` : ''}
${it.images.slice(1, 11).map(im => `<g:additional_image_link>${xml(im.full)}</g:additional_image_link>`).join('\n')}
<g:availability>in_stock</g:availability>
<g:price>${it.price.toFixed(2)} ${it.currency}</g:price>
<g:condition>used</g:condition>
<g:identifier_exists>no</g:identifier_exists>
<g:product_type>${xml(`Vintage > ${it.sectionName}`)}</g:product_type>
${it.price >= FREE_OVER && it.shipping !== 'pickup' ? `<g:shipping><g:country>US</g:country><g:price>0.00 USD</g:price></g:shipping>` : ''}
${it.weightOz ? `<g:shipping_weight>${it.weightOz} oz</g:shipping_weight>` : ''}
${it.materials[0] ? `<g:material>${xml(it.materials.slice(0, 3).join('/'))}</g:material>` : ''}
<g:custom_label_0>${xml(it.sectionName)}</g:custom_label_0>
${it.era ? `<g:custom_label_1>${xml(it.era)}</g:custom_label_1>` : ''}
</item>`.replace(/\n\n+/g, '\n')).join('\n')}
</channel>
</rss>
`;
await put('feeds/google-products.xml', feed);

/* ---- data for the cart and shipping quotes ---- */
const data = { items: items.map(({ id, listingId, title, price, etsyUrl, path, weightOz, dims, shipping }) => ({ id, listingId, title, price, path, etsyUrl, weightOz, dims, shipping })) };
await put('data/etsy-listings.json', JSON.stringify(data, null, 2) + '\n');

if (process.env.INDEXNOW_OUT && changedUrls.size) {
  await writeFile(process.env.INDEXNOW_OUT, [...changedUrls].join('\n') + '\n');
}
console.log(`${items.length} active listings in ${visible.length} sections, ${reviews.length} reviews. ${changed ? `Site updated (${changedUrls.size} pages changed).` : 'No changes.'}`);
