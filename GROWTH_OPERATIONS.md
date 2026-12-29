# Daily use

Open Settings and enable request alerts once on each private device. Disable before handing a device to someone else. Owner and admin devices receive generic website push alerts. Open the alert to see the inquiry and original photos. Registration and referral forms also create in-app reminders. Dismissal keeps the lead in Today. Mark contacted after replying.

Use New Service once at handoff. Confirm the rate, quantity and payment. The QR is the review request. No review SMS is scheduled. Optional time, costs, mileage and courtesy work improve the reports. Select draft notes from a supported photo assessment only if useful. Check the count and condition before quoting. Close an existing balance from Invoices without duplicating it.

Marketing shows Today, Campaigns, Performance and Reconciliation. The reconciliation view is non-destructive. Link only confirmed matches. Confirm a historical visit only with a known service date. Do not merge contacts based solely on a shared number. Amounts reflect recorded payments and exclude drafts, voids and refunds. Check zero invoices against originals before using profitability metrics.

# Deployment

Vercel serves the app and authenticated website intake. Firestore rules and Firebase Functions are separate deployments. Compare production rules with the repository before deploying and preserve any stricter portal controls. Verify staffUsers owner/admin roles before changing access. Test customer registration, referral, staff read and private photos. The privateConfig and pushDevices collections are server-only. The legacy SMS triggers are gated off by default in source. Check for older deployed triggers before activating a sender.

The daily Vercel job runs at 16:00 UTC. It only submits individually approved due drafts in production during Miami daytime. It requires CRON_SECRET, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_NUMBER and TWILIO_INBOUND_URL. Route signed form posts to /api/inbound-sms on the same canonical origin. Verify STOP suppression, reply capture, sender approval and consent evidence before setting both MKG_SENDER_VERIFIED and MKG_SMS_ENABLED to true. Never put these values in client environment variables. Set MKG_SMS_ENABLED to false to pause. No activation is required for the manual queue.

Ambiguous provider results are held for manual review to prevent duplicates. Check the provider before any retry. Submission is not proof of delivery. STOP blocks the number across matching profiles. START does not restore marketing consent. Legacy imports, drafts, zero totals, missing authorization, shared phones, booked and managed schedules are excluded. Website image storage is separate from SMS. SMS media intake is not configured.
