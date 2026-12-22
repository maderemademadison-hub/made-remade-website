# Made + Remade website

Plain HTML/CSS/JS with no build step. It works on GitHub Pages, Netlify or any static host.

| Page | File |
|---|---|
| Home | `index.html` |
| Shop (sections match Etsy) | `shop.html` |
| Find of the Week | `find-of-the-week.html` |
| Events | `events.html` |
| Made + Remade Retreat | `retreat.html` |
| About Us | `about.html` |
| Contact Us | `contact.html` |
| Cart & checkout | `cart.html` |

## 1. Payment setup: edit `js/config.js`

- **Venmo**: set `venmoHandle` to your Venmo username, without the @. At checkout, shoppers get a link with the amount and order number already filled in.
- **Zelle**: set `zelleRecipient` to the email or phone number your bank has registered with Zelle.
- **Cards**: create a Stripe Payment Link (Stripe dashboard → Payment Links, choose "Customers choose what to pay") or a Square checkout link, then paste it into `cardPaymentLink`. If you leave it empty, card customers are told you'll email them an invoice.
- **Order emails**: create a free form at https://formspree.io and paste its URL into `formEndpoint`. Orders, contact messages, retreat inquiries and event submissions will then arrive in your inbox. Without it, the site opens the shopper's own email app instead.
- Set `taxRate` and `localDeliveryFee` to your real values.

## 2. Adding or changing products (`shop.html`)

Copy an `<article class="product">` block and change the image, title and description. Then edit the values on its button:

- `data-id`: a unique short name, e.g. `oak-dresser`
- `data-price`: the price as a plain number, e.g. `245`
- `data-shipping`: `calc` for items that ship (free over $35, otherwise by weight and ZIP), or `pickup` for furniture
- `data-weight`: optional, the packed weight in ounces
- `data-image`: the photo path

Put web-sized photos (about 1200 px wide) in `images/web/`.
When a piece sells, delete its block, or swap the button for `<span class="badge badge-sold">Sold</span>`.

**Shop sections:** each `<section class="shop-section">` is one Etsy section. Rename them and reorder them to match Etsy exactly. Keep each section's sidebar link (`href="#section-id"`) matching its section `id`.

## Etsy sync (automatic shop updates)

Every hour, a GitHub Action (`.github/workflows/sync-etsy.yml`) runs `scripts/sync-etsy.mjs`. The script reads your **active** Etsy listings and builds, in your Etsy section order:

- a page for every listing at `/item/<id>-<title>` with all photos, the full description, era, materials, size, your Etsy **tags** (shown on the page and in the search markup), shipping and returns
- a page for every section at `/collections/<section>` with its most-used tags
- the shop page (8 pieces per section, with "See all" links), the home page's "New arrivals", section tiles and Etsy reviews
- `sitemap.xml` (every page and product photo), `llms.txt` (every item with its tags, for AI assistants) and `feeds/google-products.xml` (a product feed for Google, Pinterest and Facebook/Instagram shopping)

When something sells on Etsy, its page and card disappear within the hour, and it is removed from any shopper's cart. After each change, the Action pings IndexNow so Bing, Copilot and ChatGPT search pick up new finds quickly.

**Tags matter:** the words in your Etsy tags, titles and descriptions are what Google and AI assistants match. Use all 13 tags on Etsy, with what a shopper would type ("1970s pottery vase", "cottagecore decor"), and fill in "when made", materials, weight and size on each listing.

**One-time setup:**

1. Go to https://www.etsy.com/developers/register and create an app. Any name works, e.g. "Made + Remade website". Etsy gives you a **keystring** and a **shared secret**. A new app can take a few days to be approved.
2. In GitHub, open this repository's **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `ETSY_API_KEY`
   - Value: your keystring, a colon, then your shared secret, e.g. `abc123:xyz789`
3. Open the **Actions** tab → **Sync Etsy listings** → **Run workflow** to run it now, without waiting for the hour.

**Settings** are in `data/etsy-sync-settings.json`: the shop name, the website address, shipping (free-over amount, ship-from address, default weight and box), the return window, any Etsy sections that are pickup-only, and how many new arrivals the home page shows.

## Shipping (free over $35, otherwise by weight and ZIP)

Orders of $35 or more ship free in the U.S. Under $35, the cart asks `/api/shipping-quote` (a Cloudflare Pages Function in `functions/api/shipping-quote.js`) for a live USPS Ground Advantage rate from 53705 to the shopper's ZIP. It uses the weight and size on each Etsy listing, plus 8 oz of packing (items with no weight count as 2 lb).

One-time setup:

1. Create a free account at https://goshippo.com and copy your **live API token** (Settings → API).
2. In Cloudflare: Workers & Pages → made-remade-website → Settings → Variables and secrets → Add, type **Secret**, name `SHIPPO_API_TOKEN`, value the token. Then redeploy (Deployments → ⋯ → Retry deployment).

Until it's set up, shoppers under $35 can still order: the site tells them you'll email the shipping cost before they pay.

**Labels:** every website order that ships is also sent to your Shippo dashboard (Orders), with the customer's address, the items, the weight and the box size (in the order notes), by `functions/api/shippo-order.js`. No label is bought automatically. When the payment arrives, open the order in Shippo, check the box size, and click **Buy label**. Etsy orders can come into Shippo too: Shippo → Settings → Stores & Apps → Etsy.

**Things to know:**

- Don't edit the shop page between the `ETSY-...:START` / `END` markers by hand. The next sync overwrites it. Change listings on Etsy instead.
- Website prices are your Etsy prices.
- If something sells on the **website**, deactivate it on Etsy (or mark it sold) so it isn't sold twice. It then drops off the site at the next sync.
- If the Etsy key is wrong or Etsy is down, the run fails and GitHub emails you. The website stays as it was.
- GitHub pauses scheduled jobs after 60 days with no repository activity. If it ever stops, open the Actions tab and re-enable it.

## 3. Weekly updates

- **Find of the Week**: in `find-of-the-week.html`, change the photo, the date, the story and the button. Move last week's find into "Past finds".
- **Events**: in `events.html`, copy an `<article class="event">` block for each event. On real events, remove `is-sample` and the word "Sample". Real events also belong in the page's `application/ld+json` block as `Event` entries, which is what lets Google and AI assistants list your events.

## 4. Findability by AI and search engines

The site already includes:

- `llms.txt`: a plain-language summary of the business written for AI assistants (ChatGPT, Claude, Perplexity and others)
- `robots.txt`: explicitly welcomes search and AI crawlers, and points to the sitemap
- `sitemap.xml`: rebuilt every hour with every item page and photo
- a page per item and per section, each with Product or CollectionPage markup, price, condition, free-shipping and 7-day-return details, and your Etsy tags
- `feeds/google-products.xml`: product feed for Google Merchant Center (free listings in Google Shopping, Images and Lens), Pinterest catalogs and Meta catalogs
- IndexNow (`<key>.txt` in the root): notifies Bing and others of changed pages
- schema.org structured data (JSON-LD) on every page: business, address, payment methods, products with prices, FAQ, events, vacation rental, articles
- a meta description, a canonical URL and social share (Open Graph) tags on every page
- FAQ sections written as direct questions and answers, which AI tools quote

When the site goes live:

- Submit `https://maderemademadison.com/sitemap.xml` in Google Search Console and Bing Webmaster Tools. Bing powers ChatGPT search and Copilot.
- Google Merchant Center: add `https://maderemademadison.com/feeds/google-products.xml` as a scheduled feed (daily). Under Shipping and returns, add a U.S. shipping service with carrier-calculated USPS rates from 53705, free over $35, and a 7-day return policy.
- Pinterest: claim the website, then Catalogs → add the same feed URL. Item pages carry Rich Pin price tags automatically.
- Claim your Google Business Profile with the same name, address and email as the site.
- Keep the business name, address and links identical everywhere: Etsy, Instagram, Facebook and Google.

## Before you launch: check these

- [x] **Shop sections** come straight from Etsy and update hourly, including the home page's section tiles. Refinished Furniture and Custom Furniture are website-only, listed under "Furniture".
- [x] **Etsy sync**: running hourly with the `ETSY_API_KEY` secret.
- [ ] **Find of the Week**: still features the sample swan, owls and bunny. Pick a real Etsy piece.
- [x] **Social links**: Instagram, Facebook, TikTok, Pinterest and Etsy are set. To change one, edit `social` in `js/config.js` and the matching links in each page's footer and `llms.txt`.
- [x] **Payments**: Venmo and Zelle (with QR codes in `images/pay/`) and the Square card link are set in `js/config.js`. The Square link must let shoppers enter their own amount.
- [ ] **Domain**: the site assumes `https://maderemademadison.com`. If yours is different, search and replace it everywhere, including `sitemap.xml`, `robots.txt` and `llms.txt`.
- [ ] **Retreat details**: location, sleeps, amenities and booking links. These are marked with `EDIT` comments.
- [ ] **About story**: marked with an `EDIT` comment.
- [x] **Events**: the re:Craft and Relic Winter Market (Feb 6–7, 2027) is listed.
