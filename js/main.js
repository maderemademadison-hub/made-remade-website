/* Made + Remade — cart, checkout and forms. No libraries, no build step. */
(function () {
  'use strict';
  var C = window.MR_CONFIG || {};
  var KEY = 'mr_cart_v1';

  /* ---------- helpers ---------- */
  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  function money(n) { return '$' + (Math.round(n * 100) / 100).toFixed(2); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function save(items) { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {} updateCount(); }
  function count() { return load().reduce(function (n, i) { return n + i.qty; }, 0); }

  function updateCount() {
    var n = count();
    $$('.cart-count').forEach(function (el) { el.textContent = n; el.hidden = n === 0; });
    $$('.add-to-cart').forEach(function (b) {
      var inCart = load().some(function (i) { return i.id === b.dataset.id; });
      if (b.dataset.max === '1' || !b.dataset.max) {
        b.classList.toggle('is-added', inCart);
        b.textContent = inCart ? 'In cart' : (b.dataset.label || 'Add to cart');
      }
    });
  }

  var toastTimer;
  function toast(html) {
    var t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.innerHTML = html;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 3500);
  }

  /* ---------- add to cart ---------- */
  function addFromButton(b) {
    var items = load();
    var max = parseInt(b.dataset.max || '1', 10);
    var existing = items.filter(function (i) { return i.id === b.dataset.id; })[0];
    if (existing) {
      if (existing.qty >= max) { toast('This one-of-a-kind piece is already in your cart. <a href="/cart">View cart</a>'); return; }
      existing.qty++;
    } else {
      items.push({
        id: b.dataset.id,
        name: b.dataset.name,
        price: parseFloat(b.dataset.price),
        image: b.dataset.image || '',
        shipping: b.dataset.shipping || '0',
        max: max,
        qty: 1
      });
    }
    save(items);
    toast('Added <strong>' + esc(b.dataset.name) + '</strong>. <a href="/cart">View cart &rarr;</a>');
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('.add-to-cart');
    if (b && !b.classList.contains('is-added')) { e.preventDefault(); addFromButton(b); }
    else if (b) { e.preventDefault(); window.location.href = '/cart'; }
  });

  /* ---------- nav ---------- */
  function initNav() {
    var t = $('.nav-toggle'), nav = $('.main-nav');
    if (t && nav) t.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      t.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $$('.year').forEach(function (el) { el.textContent = new Date().getFullYear(); });
    var soc = C.social || {};
    $$('a[data-social]').forEach(function (a) { if (soc[a.dataset.social]) a.href = soc[a.dataset.social]; });
  }

  /* ---------- generic forms (contact, retreat inquiry, event submit, newsletter) ---------- */
  function formToObject(form) {
    var o = {};
    new FormData(form).forEach(function (v, k) { if (k !== '_gotcha') o[k] = v; });
    return o;
  }
  function mailtoFallback(subject, obj) {
    var body = Object.keys(obj).map(function (k) { return k + ': ' + obj[k]; }).join('\n');
    window.location.href = 'mailto:' + (C.orderEmail || '') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }
  function send(subject, obj) {
    if (!C.formEndpoint) { mailtoFallback(subject, obj); return Promise.resolve('mailto'); }
    obj._subject = subject;
    return fetch(C.formEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(obj)
    }).then(function (r) { if (!r.ok) throw new Error('send failed'); return 'sent'; });
  }

  function initForms() {
    $$('form[data-mr-form]').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (form._gotcha && form._gotcha.value) return; // spam trap
        var sib = form.nextElementSibling;
        var status = $('.form-status', form) || (sib && sib.classList.contains('form-status') ? sib : null);
        var btn = $('button[type=submit]', form);
        if (btn) btn.disabled = true;
        send(form.dataset.mrForm, formToObject(form)).then(function (how) {
          if (status) {
            status.className = 'form-status ok';
            status.textContent = how === 'mailto'
              ? 'Your email app should open with your message ready to send. If it does not, email us at ' + C.orderEmail + '.'
              : 'Thank you! Your message is on its way — we usually reply within 1–2 days.';
          }
          if (how === 'sent') form.reset();
        }).catch(function () {
          if (status) { status.className = 'form-status err'; status.textContent = 'Something went wrong. Please email us at ' + C.orderEmail + '.'; }
        }).then(function () { if (btn) btn.disabled = false; });
      });
    });
  }

  /* ---------- cart page ---------- */
  function pickupOnly(items) { return items.some(function (i) { return i.shipping === 'pickup'; }); }

  // Shipping: free at or over C.freeShippingOver; under it, a live quote by weight and ZIP
  // from /api/shipping-quote (functions/api/shipping-quote.js).
  var quote = { key: '', status: 'idle', amount: null, service: '' };
  function cartKey(items, zip) { return zip + '|' + items.map(function (i) { return i.id + 'x' + i.qty; }).join(','); }
  function subtotal(items) { return items.reduce(function (s, i) { return s + i.price * i.qty; }, 0); }
  function freeShip(items) { return C.freeShippingOver != null && subtotal(items) >= C.freeShippingOver; }

  function totals(items, method) {
    var sub = subtotal(items);
    var ship = 0, pending = false;
    if (method === 'ship' && !freeShip(items)) {
      var zip = (($('#k-zip') || {}).value || '').trim().slice(0, 5);
      if (quote.status === 'ok' && quote.key === cartKey(items, zip)) ship = quote.amount;
      else pending = true;
    }
    if (method === 'delivery') ship = C.localDeliveryFee || 0;
    var tax = sub * (C.taxRate || 0);
    return { sub: sub, ship: ship, tax: tax, total: sub + ship + tax, shipPending: pending };
  }

  function getQuote(items, zip) {
    var key = cartKey(items, zip);
    if (quote.key === key && (quote.status === 'ok' || quote.status === 'loading')) return quote.promise;
    quote = { key: key, status: 'loading', amount: null, service: '' };
    var q = quote;
    q.promise = fetch('/api/shipping-quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        zip: zip,
        street: ($('#k-addr') || {}).value || '', city: ($('#k-city') || {}).value || '', state: ($('#k-state') || {}).value || '',
        items: items.map(function (i) { return { id: i.id, qty: i.qty }; })
      })
    }).then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); }).then(function (d) {
      if (typeof d.amount !== 'number') throw new Error('no rate');
      q.status = 'ok'; q.amount = d.amount; q.service = d.service || '';
    }).catch(function () { q.status = 'error'; }).then(function () { if (quote === q) renderCart(); });
    return q.promise;
  }

  function maybeQuote() {
    var items = load();
    var sel = $('#fulfillment');
    var zipEl = $('#k-zip');
    if (!sel || !zipEl || sel.value !== 'ship' || !items.length || freeShip(items)) return;
    var zip = zipEl.value.trim().slice(0, 5);
    if (/^\d{5}$/.test(zip)) getQuote(items, zip);
  }

  function renderCart() {
    var root = $('#cart-root');
    if (!root) return;
    var items = load();
    var list = $('#cart-items');
    var checkout = $('#checkout');

    if (!items.length) {
      root.innerHTML = '<div class="empty"><h2>Your cart is empty</h2><p class="muted">Every piece is one of a kind — when it is gone, it is gone.</p><p><a class="btn" href="/shop">Browse the shop</a></p></div>';
      return;
    }

    list.innerHTML = items.map(function (i) {
      var img = i.image ? '<img src="' + esc(i.image) + '" alt="" loading="lazy">' : '<div class="ph"></div>';
      var qty = i.max > 1
        ? '<span class="qty"><button type="button" data-act="dec" data-id="' + esc(i.id) + '" aria-label="Decrease quantity">−</button><span>' + i.qty + '</span><button type="button" data-act="inc" data-id="' + esc(i.id) + '" aria-label="Increase quantity">+</button></span>'
        : '<span class="small muted">One of a kind</span>';
      var shipNote = i.shipping === 'pickup' ? 'Local pickup / delivery only' : 'Ships within the U.S.';
      return '<div class="cart-item"><div>' + img + '</div><div><h3>' + esc(i.name) + '</h3><div class="small muted">' + shipNote + '</div><div style="margin-top:8px">' + qty + '<button type="button" class="link-btn" data-act="rm" data-id="' + esc(i.id) + '">Remove</button></div></div><div class="price">' + money(i.price * i.qty) + '</div></div>';
    }).join('');

    var shipSel = $('#fulfillment');
    var shipOpt = $('option[value=ship]', shipSel);
    var po = pickupOnly(items);
    shipOpt.disabled = po;
    shipOpt.textContent = po ? 'Ship to me (not available — cart has a pickup-only piece)' : 'Ship to me';
    if (po && shipSel.value === 'ship') shipSel.value = 'pickup';
    $('#delivery-fee').textContent = money(C.localDeliveryFee || 0);
    $('#address-fields').hidden = shipSel.value === 'pickup';
    $$('#address-fields input').forEach(function (inp) { inp.required = shipSel.value !== 'pickup' && inp.dataset.req === '1'; });

    var t = totals(items, shipSel.value);
    var shipText = shipSel.value === 'pickup' ? 'Free' : money(t.ship);
    var note = $('#ship-note');
    if (shipSel.value === 'ship') {
      var left = (C.freeShippingOver || 0) - t.sub;
      if (freeShip(items)) { shipText = 'Free'; note.textContent = 'Free U.S. shipping on orders of ' + money(C.freeShippingOver) + ' or more.'; }
      else {
        note.textContent = 'Shipping is calculated by weight and ZIP code, from Madison, WI. Add ' + money(left) + ' more for free shipping.';
        if (t.shipPending) {
          var zipOk = /^\d{5}/.test(($('#k-zip').value || '').trim());
          shipText = !zipOk ? 'Enter your ZIP' : quote.status === 'loading' ? 'Calculating…' : quote.status === 'error' ? 'We’ll email it' : 'Enter your ZIP';
          if (zipOk && quote.status === 'error') note.textContent = 'We couldn’t calculate shipping right now. Place your order and we’ll email you the shipping cost before you pay.';
        } else if (quote.service) shipText = money(t.ship) + ' (' + quote.service + ')';
      }
      note.hidden = false;
    } else if (note) note.hidden = true;
    $('#t-sub').textContent = money(t.sub);
    $('#t-ship').textContent = shipText;
    $('#t-tax').textContent = money(t.tax);
    $('#t-total').textContent = money(t.total);
    $('#tax-label').textContent = 'Sales tax (' + ((C.taxRate || 0) * 100).toFixed(1) + '%)';
    checkout.hidden = false;
  }

  // Drop Etsy items from the cart once they have sold on Etsy.
  function pruneSold() {
    if (!window.fetch) return;
    var items = load();
    if (!items.some(function (i) { return i.id.indexOf('etsy-') === 0; })) return;
    fetch('/data/etsy-listings.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      if (!data || !data.items) return;
      var live = {};
      data.items.forEach(function (i) { live[i.id] = true; });
      var cur = load();
      var gone = cur.filter(function (i) { return i.id.indexOf('etsy-') === 0 && !live[i.id]; });
      if (!gone.length) return;
      save(cur.filter(function (i) { return gone.indexOf(i) === -1; }));
      renderCart();
      toast('Sorry, ' + gone.map(function (i) { return '<strong>' + esc(i.name) + '</strong>'; }).join(', ') + (gone.length > 1 ? ' have' : ' has') + ' sold and ' + (gone.length > 1 ? 'were' : 'was') + ' removed from your cart.');
    }).catch(function () {});
  }

  function initCart() {
    var root = $('#cart-root');
    if (!root) return;
    pruneSold();
    $('#cart-items').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var items = load();
      var it = items.filter(function (i) { return i.id === b.dataset.id; })[0];
      if (!it) return;
      if (b.dataset.act === 'inc' && it.qty < it.max) it.qty++;
      if (b.dataset.act === 'dec') it.qty--;
      if (b.dataset.act === 'rm' || it.qty < 1) items = items.filter(function (i) { return i !== it; });
      save(items);
      renderCart();
      maybeQuote();
    });
    $('#fulfillment').addEventListener('change', function () { renderCart(); maybeQuote(); });
    $('#k-zip').addEventListener('input', function () { renderCart(); maybeQuote(); });
    $('#fulfillment option[value=pickup]').textContent = 'Local pickup — free (' + (C.pickupLocation || 'Madison, WI') + ')';
    $$('.zelle-recipient').forEach(function (el) { el.textContent = C.zelleRecipient || C.zelleName; });
    $$('.venmo-handle').forEach(function (el) { el.textContent = '@' + C.venmoHandle; });

    $('#checkout').addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.target;
      if (form._gotcha && form._gotcha.value) return;
      var items = load();
      if (!items.length) return;
      var fulfill = form.fulfillment.value;
      var zip = form.zip.value.trim().slice(0, 5);
      if (fulfill === 'ship' && !freeShip(items) && /^\d{5}$/.test(zip) && !(quote.key === cartKey(items, zip) && quote.status === 'error')) {
        var btn0 = $('button[type=submit]', form);
        btn0.disabled = true;
        return getQuote(items, zip).then(function () { btn0.disabled = false; placeOrder(form, load()); });
      }
      placeOrder(form, items);
    });
  }

  function placeOrder(form, items) {
    {
      var method = form.payment.value;
      var fulfill = form.fulfillment.value;
      var t = totals(items, fulfill);
      var orderId = 'MR-' + Date.now().toString(36).toUpperCase().slice(-6);
      var lines = items.map(function (i) { return i.qty + ' × ' + i.name + ' (' + money(i.price) + ')'; }).join('\n');
      var order = {
        order: orderId,
        name: form.elements.fullname.value,
        email: form.email.value,
        phone: form.phone.value,
        fulfillment: fulfill,
        address: fulfill === 'pickup' ? 'Local pickup' : [form.address.value, form.city.value, form.state.value, form.zip.value].join(', '),
        payment: method,
        items: lines,
        subtotal: money(t.sub),
        shipping: t.shipPending ? 'To be calculated (we will email it)' : (fulfill === 'ship' && t.ship === 0 ? 'Free' : money(t.ship)) + (fulfill === 'ship' && quote.service && !t.shipPending && t.ship ? ' ' + quote.service : ''),
        tax: money(t.tax),
        total: money(t.total),
        notes: form.notes.value
      };
      var btn = $('button[type=submit]', form);
      btn.disabled = true;

      // Shipping orders also go to the Shippo dashboard, ready for a label once payment arrives.
      if (fulfill === 'ship' && window.fetch) {
        try {
          fetch('/api/shippo-order', {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              order: orderId, name: form.elements.fullname.value, email: form.email.value, phone: form.phone.value,
              street: form.address.value, city: form.city.value, state: form.state.value, zip: form.zip.value,
              payment: method, shipping: t.shipPending ? 0 : t.ship, shippingService: t.shipPending ? 'To be calculated' : (t.ship ? quote.service : 'Free shipping'),
              tax: t.tax, items: items.map(function (i) { return { id: i.id, qty: i.qty, name: i.name, price: i.price }; })
            })
          }).catch(function () {});
        } catch (err) {}
      }

      var done = function (how) {
        showPayment(order, t.total, how, t.shipPending);
        save([]);
      };
      if (C.formEndpoint) {
        send('New order ' + orderId + ' — ' + money(t.total) + ' via ' + method, order)
          .then(function () { done('sent'); })
          .catch(function () { done('mailto-needed'); });
      } else {
        done('mailto-needed');
      }
    }
  }

  function showPayment(order, total, how, shipPending) {
    var box = $('#cart-root');
    var amt = total.toFixed(2);
    var note = 'Made + Remade order ' + order.order;
    var mailBody = Object.keys(order).map(function (k) { return k + ': ' + order[k]; }).join('\n');
    var mailHref = 'mailto:' + C.orderEmail + '?subject=' + encodeURIComponent('Order ' + order.order) + '&body=' + encodeURIComponent(mailBody);
    var html = '<div class="pay-instructions narrow"><span class="eyebrow">Order ' + esc(order.order) + '</span><h2>Thank you, ' + esc(order.name.split(' ')[0]) + '!</h2><p class="script" style="color:var(--gold-dark)">Thank you for giving it a second life.</p>';
    if (shipPending) html += '<p><strong>Please wait to pay:</strong> we’ll email you the shipping cost within one business day. Your total so far is <strong>' + money(total) + '</strong> plus shipping, and your pieces are held for you until then.</p>';
    else html += '<p>Your total is <strong>' + money(total) + '</strong>. Your pieces are held for you for 24 hours while we wait for payment.</p>';

    if (order.payment === 'venmo') {
      // venmo:// opens the app on phones; the account.venmo.com link is the web fallback.
      var vq = 'txn=pay&recipients=' + encodeURIComponent(C.venmoHandle) + '&amount=' + amt + '&note=' + encodeURIComponent(note);
      var vapp = 'venmo://paycharge?' + vq;
      var vweb = 'https://account.venmo.com/pay?' + vq;
      var phone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      html += '<h3>Pay with Venmo</h3><p>Send <strong>' + money(total) + '</strong> to <strong>@' + esc(C.venmoHandle) + '</strong> with the note <strong>' + esc(order.order) + '</strong>.</p>';
      html += '<p><a class="btn" id="venmo-open" href="' + esc(phone ? vapp : vweb) + '"' + (phone ? '' : ' target="_blank" rel="noopener"') + '>Open Venmo</a></p>';
      html += '<p class="small muted">' + (phone ? 'This opens the Venmo app with the amount and note filled in. No app? <a href="' + esc(vweb) + '" target="_blank" rel="noopener">Pay on venmo.com</a>.' : 'This opens venmo.com with the amount and note filled in.') + ' Or open Venmo yourself and search for <strong>@' + esc(C.venmoHandle) + '</strong>.</p>';
      if (C.venmoQr) html += '<p class="small muted">On a computer? Scan this code with your phone’s camera:</p><img class="pay-qr" src="' + esc(C.venmoQr) + '" alt="Venmo QR code for @' + esc(C.venmoHandle) + '" width="240">';
    } else if (order.payment === 'zelle') {
      var zTo = C.zelleRecipient ? '<strong>' + esc(C.zelleRecipient) + '</strong> (' + esc(C.zelleName) + ')' : '<strong>' + esc(C.zelleName) + '</strong> by scanning the code below';
      html += '<h3>Pay with Zelle</h3><ol><li>Open your bank’s app and choose <strong>Zelle</strong>' + (C.zelleQr ? ', then tap the QR-code scanner' : '') + '.</li><li>Send <strong>' + money(total) + '</strong> to ' + zTo + '.</li><li>Put <strong>' + esc(order.order) + '</strong> in the memo.</li></ol>';
      if (C.zelleQr) html += '<img class="pay-qr" src="' + esc(C.zelleQr) + '" alt="Zelle QR code for ' + esc(C.zelleName) + '" width="240">';
    } else {
      if (C.cardPaymentLink) {
        var curl = C.cardPaymentLink;
        if (/stripe\.com/.test(curl)) { // Stripe links can carry the order number and email
          curl += (curl.indexOf('?') > -1 ? '&' : '?') + 'client_reference_id=' + encodeURIComponent(order.order) + '&prefilled_email=' + encodeURIComponent(order.email);
        }
        html += '<h3>Pay by card</h3><ol><li>Tap the button below to open our secure Square checkout.</li><li>Enter <strong>' + money(total) + '</strong> as the amount.</li><li>If there is a note field, add your order number <strong>' + esc(order.order) + '</strong>.</li></ol><p class="small muted">Visa, Mastercard, Amex, Discover, Apple Pay and Google Pay are accepted.</p><p><a class="btn" href="' + esc(curl) + '" target="_blank" rel="noopener">Pay ' + money(total) + ' securely</a></p>';
      } else {
        html += '<h3>Pay by card</h3><p>We will email a secure card invoice to <strong>' + esc(order.email) + '</strong> shortly. You can pay it with any major card, Apple Pay or Google Pay.</p>';
      }
    }

    if (how === 'mailto-needed') {
      html += '<hr><p><strong>One more step:</strong> please send us your order details so we can reserve your pieces.</p><p><a class="btn btn-outline" href="' + mailHref + '">Email my order to Made + Remade</a></p>';
    } else {
      html += '<p class="small muted">A copy of your order has been sent to us. We will confirm by email once payment arrives.</p>';
    }
    html += '<details style="margin-top:18px"><summary>Order summary</summary><pre style="white-space:pre-wrap;font-family:inherit;font-size:.9rem">' + esc(mailBody) + '</pre></details></div>';
    box.innerHTML = html;
    var vo = $('#venmo-open');
    if (vo && /^venmo:/.test(vo.getAttribute('href'))) {
      // If the app isn't installed nothing happens, so fall back to the website.
      vo.addEventListener('click', function () {
        var left = false;
        var onHide = function () { left = true; };
        document.addEventListener('visibilitychange', onHide, { once: true });
        window.addEventListener('pagehide', onHide, { once: true });
        setTimeout(function () { if (!left && !document.hidden) window.location.href = vweb; }, 1800);
      });
    }
    window.scrollTo(0, 0);
  }

  /* ---------- events filter ---------- */
  function initEventFilter() {
    var bar = $('.filter-bar');
    if (!bar) return;
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      $$('.chip', bar).forEach(function (c) { c.setAttribute('aria-pressed', c === b ? 'true' : 'false'); });
      var f = b.dataset.filter;
      $$('.event').forEach(function (ev) { ev.hidden = f !== 'all' && ev.dataset.type !== f; });
    });
  }

  // Section links from other pages (e.g. shop.html#bedding) still land in the right
  // place if the Etsy section is named a little differently (e.g. #bedding-quilts-and-linens).
  function fixShopAnchor() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (!h || document.getElementById(h) || !$('.shop-section')) return;
    var first = h.split('-')[0];
    var t = $$('.shop-section').filter(function (s) { return s.id.indexOf(first) === 0; })[0];
    if (t) t.scrollIntoView({ behavior: 'instant', block: 'start' });
  }

  window.addEventListener('load', fixShopAnchor);
  document.addEventListener('DOMContentLoaded', function () {
    fixShopAnchor();
    initNav();
    initForms();
    initCart();
    renderCart();
    initEventFilter();
    updateCount();
  });
})();
