import test from 'node:test'
import assert from 'node:assert/strict'
import { validateOrder, checkoutParams, validPaidSession, hash, tokenMatches, cardEmail, configured, PROMO, PRICE, VALUE } from '../server/gift-cards.mjs'
import Stripe from 'stripe'
const raw={orderId:'11111111-1111-4111-8111-111111111111',statusSecret:'a'.repeat(64),quantity:2,name:'Example Buyer',email:'EXAMPLE@example.com',recipientEmail:'gift@example.com',message:'<script>hello</script>'}
test('Server fixes both price and gift value and rejects excessive quantity',()=>{
 const o=validateOrder(raw);assert.equal(o.quantity,2);assert.equal(o.email,'example@example.com');assert.throws(()=>validateOrder({...raw,quantity:6}));assert.throws(()=>validateOrder({...raw,quantity:1.5}));assert.throws(()=>validateOrder({...raw,recipientEmail:'invalid'}))
 const session=checkoutParams({...o,expiresAt:1800000000},raw.statusSecret);assert.equal(session.line_items[0].price_data.unit_amount,PRICE);assert.equal(session.line_items[0].quantity,2);assert.equal(VALUE,15000);assert.equal(session.metadata.mkg_campaign,PROMO);assert.equal(session.adaptive_pricing.enabled,false);assert(!('payment_method_types' in session));assert(session.success_url.includes('#order='));
})
test('Only valid paid Stripe sessions with matching order and exact amounts can issue gift cards',()=>{
 const o={...validateOrder(raw),stripeSessionId:'cs_test_example'};
 const session={id:'cs_test_example',livemode:false,mode:'payment',status:'complete',payment_status:'paid',currency:'usd',amount_total:20000,amount_subtotal:20000,client_reference_id:o.orderId,metadata:{mkg_gift_order:o.orderId,mkg_campaign:PROMO}};
 assert(validPaidSession(o,session,true));for(const patch of [{payment_status:'unpaid'},{amount_total:1},{currency:'eur'},{id:'cs_other'},{livemode:true},{metadata:{}}])assert(!validPaidSession(o,{...session,...patch},true))
})
test('Status secret must match constant time hash; missing credentials keep checkout off',()=>{assert(tokenMatches({statusHash:hash(raw.statusSecret)},raw.statusSecret));assert(!tokenMatches({statusHash:hash(raw.statusSecret)},'b'.repeat(64)));assert(!configured({}));})
test('Gift email includes unique PNG QR and escapes gift text',async()=>{const o=validateOrder(raw),email=await cardEmail(o,{code:'c'.repeat(48),displayCode:'CCCCCCCC'});assert.equal(email.to[0],'gift@example.com');assert(email.html.includes('&lt;script&gt;'));assert(!email.html.includes('<script>'));assert.equal(Buffer.from(email.attachments[0].content,'base64').subarray(1,4).toString(),'PNG');assert(email.html.includes('#card='+'c'.repeat(48)));})
test('Stripe signature tampering is rejected',()=>{const stripe=new Stripe('sk_test_placeholder');const payload='{"type":"checkout.session.completed"}';const secret='whsec_test_placeholder';const header=stripe.webhooks.generateTestHeaderString({payload,secret});assert.equal(stripe.webhooks.constructEvent(payload,header,secret).type,'checkout.session.completed');assert.throws(()=>stripe.webhooks.constructEvent(payload+' ',header,secret));})
