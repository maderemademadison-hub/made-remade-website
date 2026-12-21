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
- `data-shipping`: the shipping cost in dollars, or `pickup` for furniture
- `data-image`: the photo path

Put web-sized photos (about 1200 px wide) in `images/web/`.
When a piece sells, delete its block, or swap the button for `<span class="badge badge-sold">Sold</span>`.

**Shop sections:** each `<section class="shop-section">` is one Etsy section. Rename them and reorder them to match Etsy exactly. Keep each section's sidebar link (`href="#section-id"`) matching its section `id`.

## 3. Weekly updates

- **Find of the Week**: in `find-of-the-week.html`, change the photo, the date, the story and the button. Move last week's find into "Past finds".
- **Events**: in `events.html`, copy an `<article class="event">` block for each event. On real events, remove `is-sample` and the word "Sample". Real events also belong in the page's `application/ld+json` block as `Event` entries, which is what lets Google and AI assistants list your events.

## 4. Findability by AI and search engines

The site already includes:

- `llms.txt`: a plain-language summary of the business written for AI assistants (ChatGPT, Claude, Perplexity and others)
- `robots.txt`: explicitly welcomes search and AI crawlers, and points to the sitemap
- `sitemap.xml`: update `lastmod` when you change pages
- schema.org structured data (JSON-LD) on every page: business, address, payment methods, products with prices, FAQ, events, vacation rental, articles
- a meta description, a canonical URL and social share (Open Graph) tags on every page
- FAQ sections written as direct questions and answers, which AI tools quote

When the site goes live:

- Submit the sitemap in Google Search Console and Bing Webmaster Tools. Bing powers ChatGPT search and Copilot.
- Claim your Google Business Profile with the same name, address and email as the site.
- Keep the business name, address and links identical everywhere: Etsy, Instagram, Facebook and Google.

## Before you launch: check these

- [ ] **Shop sections** match Etsy: Vintage Pottery, Christmas, Easter, Fall Decor, Mid Century Modern, Cottagecore, Dining and Serveware, Bedding, Quilts and Linens. Refinished Furniture and Custom Furniture are website-only, listed under "Furniture". Sections with no photos yet show a "More … on Etsy" card. Replace it with real items as you add them.
- [ ] **Product prices**: the $45 bunny, $38 owls and $32 swan are placeholders.
- [x] **Social links**: Instagram, Facebook, TikTok and Etsy are set. To change one, edit `social` in `js/config.js` and the matching links in each page's footer and `llms.txt`.
- [x] **Venmo and Zelle**: set in `js/config.js`, with QR codes in `images/pay/`. Card payments still need a Stripe or Square link in `cardPaymentLink`.
- [ ] **Domain**: the site assumes `https://madeandremade.com`. If yours is different, search and replace it everywhere, including `sitemap.xml`, `robots.txt` and `llms.txt`.
- [ ] **Retreat details**: location, sleeps, amenities and booking links. These are marked with `EDIT` comments.
- [ ] **About story**: marked with an `EDIT` comment.
- [ ] **Events**: replace the three sample events.
