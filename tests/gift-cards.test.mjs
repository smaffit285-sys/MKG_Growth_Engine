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

test('Paid checkout issues cards once, delivers them once, and tracks the balance on redemption', async () => {
 const {fulfillPaid, redeem, publicCard} = await import('../server/gift-cards.mjs')
 const oldKey=process.env.RESEND_API_KEY, oldStripe=process.env.STRIPE_SECRET_KEY, oldFetch=globalThis.fetch
 process.env.RESEND_API_KEY='mock-email-provider'
 delete process.env.STRIPE_SECRET_KEY
 const data = new Map()
 const doc = (path) => ({id:path.split('/').at(-1), path,
   async get(){return {exists:data.has(path),data:()=>data.get(path)}},
   async set(v,opts){data.set(path,opts?.merge?{...data.get(path),...v}:v)}
 })
 const db = {collection:(path)=>({doc:(id)=>doc(path+'/'+id)}),async runTransaction(fn){
   const writes=[]
   const result=await fn({get:r=>r.get(),set:(r,v,o)=>writes.push(()=>r.set(v,o)),
     update:(r,v)=>writes.push(()=>r.set(v,{merge:true})),
     create:(r,v)=>writes.push(()=>{assert(!data.has(r.path),'duplicate document');return r.set(v)})})
   for(const w of writes)await w()
   return result
 }}
 const o={...validateOrder(raw),recipientEmail:'',status:'reserved',limitKeys:['limit'],customerId:'example',stripeSessionId:'cs_live_mock'}
 data.set('giftOrders/'+o.orderId,o); data.set('giftLimits/limit',{reserved:2,purchased:0})
 const session={id:'cs_live_mock',livemode:true,mode:'payment',status:'complete',payment_status:'paid',currency:'usd',amount_total:20000,amount_subtotal:20000,client_reference_id:o.orderId,metadata:{mkg_campaign:PROMO,mkg_gift_order:o.orderId},payment_intent:'pi_mock'}
 const stripe={checkout:{sessions:{retrieve:async()=>session}},paymentIntents:{retrieve:async()=>({status:'succeeded',latest_charge:{refunded:false,disputed:false,amount_refunded:0}})}}
 let mailCount=0
 globalThis.fetch=async(url,opts)=>{assert.equal(url,'https://api.resend.com/emails');const payload=JSON.parse(opts.body);assert.equal(payload.to[0],'example@example.com');assert.equal(payload.attachments.length,1);return {ok:true,json:async()=>({id:'mock-'+(++mailCount)})}}
 try{
  await fulfillPaid(db,stripe,session.id);await fulfillPaid(db,stripe,session.id)
  const order=data.get('giftOrders/'+o.orderId);assert.equal(order.status,'paid');assert.equal(mailCount,2);assert.equal(order.cardIds.length,2);assert.notEqual(order.cardIds[0],order.cardIds[1]);assert.equal(data.get('giftLimits/limit').purchased,2)
  const card=data.get('giftCards/'+order.cardIds[0]),actionId='22222222-2222-4222-8222-222222222222';assert.equal((await publicCard(db,card.code)).balanceCents,15000)
  assert.equal((await redeem(db,{code:card.code,amountCents:4500,actionId},'staff')).balanceCents,10500)
  assert.equal((await redeem(db,{code:card.code,amountCents:4500,actionId},'staff')).balanceCents,10500)
  await assert.rejects(redeem(db,{code:card.code,amountCents:15000,actionId:'33333333-3333-4333-8333-333333333333'},'staff'))
 } finally {globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=oldKey;if(oldStripe!==undefined)process.env.STRIPE_SECRET_KEY=oldStripe}
})
