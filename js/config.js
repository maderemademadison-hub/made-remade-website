/*
 * Made + Remade — store settings.
 * This is the ONE file to edit for payment details, shipping and tax.
 * See README.md for step-by-step setup.
 */
window.MR_CONFIG = {
  businessName: 'Made + Remade LLC',

  // Where order and contact-form notifications go.
  orderEmail: 'info@maderemademadison.com',

  // Optional but recommended: a free Formspree form endpoint
  // (https://formspree.io) so orders and messages arrive by email
  // without the shopper's email app opening. Example:
  // formEndpoint: 'https://formspree.io/f/abcdwxyz',
  formEndpoint: 'https://formspree.io/f/mqpbyrjy',

  // Venmo username WITHOUT the @. Used to build a pay link with the amount filled in.
  venmoHandle: 'maderemade',
  venmoQr: '/images/pay/venmo-qr.png',

  // Zelle: the name shoppers will see, and your Zelle QR code.
  // zelleRecipient is optional: put an email or US mobile number here only if you
  // want it shown as text. Left empty, shoppers scan the QR code instead.
  zelleName: 'Sara Gilbertson Ley',
  zelleRecipient: '',
  zelleQr: '/images/pay/zelle-qr.png',

  // Social links (also written into each page's footer and llms.txt).
  social: {
    instagram: 'https://www.instagram.com/madeandremadellc',
    facebook: 'https://www.facebook.com/share/1FYZGEf31t/',
    tiktok: 'https://www.tiktok.com/@maderemade',
    pinterest: 'https://pin.it/3tNArnTM4',
    etsy: 'https://www.etsy.com/shop/MadeRemadeLLC'
  },

  // Card payments: a Square (or Stripe) payment link where the shopper enters the amount.
  // Leave empty and card orders will be sent a secure invoice by email instead.
  cardPaymentLink: 'https://square.link/u/3w0VZppz',

  // Sales tax rate applied to the subtotal (0.055 = 5.5%, Wisconsin + Dane County).
  // Confirm with your accountant.
  taxRate: 0.055,

  // Shipping. Orders at or over freeShippingOver ship free in the U.S. Under it, the cart asks
  // /api/shipping-quote for a USPS rate by weight and ZIP (needs SHIPPO_API_TOKEN in Cloudflare;
  // see README). Products marked data-shipping="pickup" (furniture) can't be shipped.
  freeShippingOver: 35,
  localDeliveryFee: 35,          // Madison-area delivery for pickup-only pieces
  pickupLocation: '50 S Eau Claire Ave, Madison, WI'
};
