/*
 * Made + Remade — store settings.
 * This is the ONE file to edit for payment details, shipping and tax.
 * See README.md for step-by-step setup.
 */
window.MR_CONFIG = {
  businessName: 'Made + Remade LLC',

  // Where order and contact-form notifications go.
  orderEmail: 'info@madeandremade.com',

  // Optional but recommended: a free Formspree form endpoint
  // (https://formspree.io) so orders and messages arrive by email
  // without the shopper's email app opening. Example:
  // formEndpoint: 'https://formspree.io/f/abcdwxyz',
  formEndpoint: '',

  // Venmo username WITHOUT the @. Used to build a pay link with the amount filled in.
  venmoHandle: 'MadeRemade',

  // Zelle: the email or US mobile number registered with Zelle, and the name shoppers will see.
  zelleRecipient: 'info@madeandremade.com',
  zelleName: 'Made + Remade LLC',

  // Card payments: paste a Stripe Payment Link or Square checkout link here.
  // Leave empty and card orders will be sent a secure invoice by email instead.
  cardPaymentLink: '',

  // Sales tax rate applied to the subtotal (0.055 = 5.5%, Wisconsin + Dane County).
  // Confirm with your accountant.
  taxRate: 0.055,

  // Shipping. Each product sets its own shipping cost with data-shipping="12"
  // or data-shipping="pickup" for local-pickup-only pieces (furniture).
  localDeliveryFee: 35,          // Madison-area delivery for pickup-only pieces
  pickupLocation: '50 S Eau Claire Ave, Madison, WI'
};
