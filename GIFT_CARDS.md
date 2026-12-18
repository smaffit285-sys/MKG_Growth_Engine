# MKG Christmas gift cards (2026)

The offer is $100 USD for $150 in sharpening credit, up to five cards per customer. The offer ends December 25 at 11:59 PM Eastern. A card is not issued until a matched Stripe Checkout session has been verified as paid. No card details are handled by MKG. Unique bearer QR tokens are private; the customer only sees a balance and staff must authenticate to redeem.

## Server-only Vercel configuration (Growth Engine)

- `STRIPE_SECRET_KEY`: a dedicated restricted Stripe key with Checkout Sessions write, Payment Intents read, Charges and Refunds read, and catalog Products/Prices write (inline price data). Never commit it or use a public/client prefix. Do not grant refund, payout, or transfer write access.
- `STRIPE_WEBHOOK_SECRET`: signing secret for the endpoint `/api/stripe-webhook` on the verified Growth Engine hostname. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`.
- `GIFT_CARD_CHECKOUT_ENABLED`: leave unset/false until verified. Set `true` only after successful checkout and fulfillment testing.
- `RESEND_API_KEY`, `RESEND_EMAIL_DOMAIN`: existing server-side email integration.

Use separate Stripe sandbox credentials in a protected Preview environment and `GIFT_CARD_TEST_MODE=true`, `GIFT_CARD_TEST_SITE_URL` set to the trusted website Preview URL. Sandbox orders/cards/limits/redemptions do not use production collections. The website Preview environment must point `MKG_CRM_INGEST_URL` at the corresponding Growth Engine preview intake endpoint. The sandbox requires a sandbox webhook endpoint and signing secret; never put a live Stripe key in Preview.

## Checks

`node --test tests/gift-cards.test.mjs` checks server totals, quantity, payment matching, status authentication, QR content, and webhook signatures. In sandbox, verify a one-card order with Stripe's test payment method, redirect to the success page, confirm digital delivery, then verify a partial redemption in the staff Gift Cards dashboard. Exercise cancellation, duplicate webhook delivery, and a refund/dispute hold. Only use test emails and never submit real card details in a sandbox.

The offer must remain disabled when credentials are missing. Confirm callback URLs use the production domain before switching live; send an approved real test purchase only if the owner requests it. On launch, check live config, public purchase page, webhook health, Growth Engine Gift Cards view, and update the Google Business holiday post link. Do not publish paid ad traffic to an inactive or unverified checkout.
