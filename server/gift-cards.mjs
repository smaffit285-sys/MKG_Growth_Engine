import Stripe from 'stripe'
import QRCode from 'qrcode'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { findCustomer, normalizePhone } from '../api/website-intake.js'

export const PROMO = 'christmas-2026'
export const PRICE = 10000
export const VALUE = 15000
export const LIMIT = 5
export const END = Date.parse('2026-12-26T05:00:00Z') // Christmas Day, Eastern Time
export const SITE = 'https://www.miamiknifeguy.com'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const secret = /^[0-9a-f]{48,64}$/i
export const hash = input => createHash('sha256').update(String(input)).digest('hex')
const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : ''
const emailValid = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254
const escape = s => String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export class GiftError extends Error { constructor(message, status = 400) { super(message); this.status = status } }
export function testMode(env = process.env) { return /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || '') }
export function configured(env = process.env) {
  const key = env.STRIPE_SECRET_KEY || ''
  return env.GIFT_CARD_CHECKOUT_ENABLED === 'true' && /^(sk|rk)_(live|test)_/.test(key)
    && Boolean(env.STRIPE_WEBHOOK_SECRET && env.RESEND_API_KEY)
    && (!testMode(env) || env.GIFT_CARD_TEST_MODE === 'true')
}
function siteOrigin(env = process.env) {
  // Never allow a customer to select the destination of checkout or redemption links.
  if (testMode(env) && env.GIFT_CARD_TEST_MODE === 'true' && env.GIFT_CARD_TEST_SITE_URL) {
    const u = new URL(env.GIFT_CARD_TEST_SITE_URL)
    if (u.protocol === 'https:' && u.hostname.endsWith('-smaffit285-sys-projects.vercel.app')) return u.origin
  }
  return SITE
}
export function gateway() { if (!process.env.STRIPE_SECRET_KEY) throw new GiftError('Checkout is not yet available.', 503); return new Stripe(process.env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 10000 }) }
export function collections(db, test = testMode()) {
  const prefix = test ? 'sandboxGift' : 'gift'
  return { orders: db.collection(prefix + 'Orders'), cards: db.collection(prefix + 'Cards'), limits: db.collection(prefix + 'Limits'), uses: db.collection(prefix + 'Redemptions') }
}
export function validateOrder(raw) {
  if (!raw || typeof raw !== 'object' || !uuid.test(raw.orderId || '') || !secret.test(raw.statusSecret || '')) throw new GiftError('Please reload and try again.')
  const quantity = raw.quantity, name = clean(raw.name, 120), email = clean(raw.email, 254).toLowerCase(), phone = normalizePhone(raw.phone)
  const recipientEmail = clean(raw.recipientEmail, 254).toLowerCase(), recipientName = clean(raw.recipientName, 120), message = clean(raw.message, 300)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMIT) throw new GiftError('Choose one to five cards.')
  if (name.length < 2 || !emailValid(email) || (recipientEmail && !emailValid(recipientEmail))) throw new GiftError('Please check your name and email addresses.')
  if (phone && phone.length !== 10) throw new GiftError('Enter a valid US phone number or leave it blank.')
  if (raw.honeypot) throw new GiftError('Please reload and try again.')
  const attribution = Object.fromEntries(['utm_source','utm_medium','utm_campaign','utm_content','utm_term','gclid'].flatMap(k => typeof raw.attribution?.[k] === 'string' ? [[k, clean(raw.attribution[k], 300)]] : []))
  return {orderId:raw.orderId, statusHash:hash(raw.statusSecret), quantity, name, email, phone, recipientEmail, recipientName, message, attribution}
}
export function checkoutParams(order, statusSecret) {
  return { mode:'payment', integration_identifier:'mkg_gifts_kswfgqnj', adaptive_pricing:{enabled:false}, customer_email:order.email, client_reference_id:order.orderId,
    metadata:{mkg_gift_order:order.orderId, mkg_campaign:PROMO}, payment_intent_data:{metadata:{mkg_gift_order:order.orderId,mkg_campaign:PROMO}},
    line_items:[{price_data:{currency:'usd',unit_amount:PRICE,product_data:{name:'Miami Knife Guy — $150 sharpening gift card',description:'Christmas offer: $50 bonus sharpening value per card'}},quantity:order.quantity}],
    success_url:`${siteOrigin()}/gift-cards/success/#order=${order.orderId}&key=${statusSecret}`,
    cancel_url:`${siteOrigin()}/gift-cards/?cancelled=1`, expires_at:order.expiresAt,
  }
}
const privateDetails = o => ({quantity:o.quantity, amountPaidCents:o.quantity*PRICE, sharpeningValueCents:o.quantity*VALUE, campaign:PROMO, orderId:o.orderId})
const reservationIds = o => [hash(`${PROMO}:email:${o.email}`), ...(o.phone ? [hash(`${PROMO}:phone:${o.phone}`)] : []), ...(o.customerId ? [hash(`${PROMO}:customer:${o.customerId}`)] : [])]
const orderFingerprint = o => hash(JSON.stringify([o.statusHash,o.quantity,o.name,o.email,o.phone,o.recipientEmail,o.recipientName,o.message]))
export async function createCheckout(db, stripe, raw, now = Date.now()) {
  if (!configured() || now >= END) throw new GiftError(now >= END ? 'The Christmas promotion has ended.' : 'Online checkout is being prepared. Please check back shortly.', 503)
  const o = validateOrder(raw), {orders,limits} = collections(db), ref = orders.doc(o.orderId)
  const existing = await ref.get()
  let customerRef = null
  if (!existing.exists && !testMode()) customerRef = await findCustomer(db,o.phone,o.email,'') || db.collection('customers').doc()
  let order = await db.runTransaction(async tx => {
    const snap = await tx.get(ref)
    if (snap.exists) {
      const data = snap.data(); if (data.fingerprint !== orderFingerprint(o)) throw new GiftError('This request has changed. Start a new order.',409)
      return data
    }
    const base = {...o, customerId:customerRef?.id || '', campaign:PROMO, status:'reserved', paidCents:0, valueCents:o.quantity*VALUE, expiresAt:Math.floor(now/1000)+40*60, fingerprint:orderFingerprint(o), createdAt:FieldValue.serverTimestamp(), createdMs:now}
    const keys = reservationIds(base), refs = keys.map(k=>limits.doc(k)), counts = await Promise.all(refs.map(r=>tx.get(r)))
    if (counts.some(s=>(s.data()?.reserved || 0)+(s.data()?.purchased || 0)+o.quantity > LIMIT)) throw new GiftError('The Christmas limit is five cards per customer, including any open checkout. Complete or let your previous checkout expire.',409)
    refs.forEach((r,i)=>tx.set(r,{reserved:(counts[i].data()?.reserved||0)+o.quantity,purchased:counts[i].data()?.purchased||0},{merge:true}))
    tx.create(ref,{...base,limitKeys:keys})
    if (customerRef) {
      tx.set(customerRef,{name:o.name,contactName:o.name,firstName:o.name.split(/\s+/)[0],email:o.email,normalizedEmail:o.email,...(o.phone?{phone:o.phone,normalizedPhone:o.phone}:{}),leadSource:'christmas_gift_card',latestServiceType:'gift_card',lastContactAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true})
      tx.set(db.collection('customerEvents').doc(`gift-order:${o.orderId}`),{eventType:'gift_card_order',source:'christmas_gift_card',serviceType:'gift_card',customerId:customerRef.id,contact:{name:o.name,email:o.email,...(o.phone?{phone:o.phone}:{})},details:{...privateDetails(base),amountPaidCents:0,status:'checkout_pending'},attribution:o.attribution,createdAt:FieldValue.serverTimestamp()})
    }
    return {...base,limitKeys:keys}
  })
  if (order.status === 'paid') return {paid:true}
  if (order.status !== 'reserved') throw new GiftError('This checkout has expired. Start a new order.',409)
  if (order.stripeSessionId) {
    const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId)
    if (session.status === 'open' && session.url) return {url:session.url}
    if (session.payment_status === 'paid') return {paid:true}
    if (session.status === 'expired') await expireOrder(db,session)
    throw new GiftError('This checkout is no longer open. Start a new order.',409)
  }
  // The stable Stripe idempotency key handles lost responses; never issue a card here.
  let session
  try { session = await stripe.checkout.sessions.create(checkoutParams(order,raw.statusSecret),{idempotencyKey:`mkg-gift-${order.orderId}`}) }
  catch (error) {
    // Only a definite validation/authorization rejection can safely release a reservation.
    // Network failures and idempotency conflicts could mean Stripe did create a session.
    if (['StripeInvalidRequestError','StripeAuthenticationError','StripePermissionError'].includes(error?.type) && error?.code !== 'idempotency_key_in_use') {
      await releaseUncreatedOrder(db,order)
      throw new GiftError('Checkout could not open. Start a new order or contact MKG.',503)
    }
    throw error
  }
  await ref.set({stripeSessionId:session.id,checkoutCreatedAt:FieldValue.serverTimestamp()},{merge:true})
  if (!session.url) throw new GiftError('Checkout could not open. Try again.',503)
  return {url:session.url}
}
async function releaseUncreatedOrder(db, order) {
  const {orders,limits}=collections(db),ref=orders.doc(order.orderId)
  await db.runTransaction(async tx=>{
    const o=(await tx.get(ref)).data();if(!o||o.status!=='reserved'||o.stripeSessionId)return
    const refs=o.limitKeys.map(k=>limits.doc(k)),counts=await Promise.all(refs.map(r=>tx.get(r)))
    refs.forEach((r,i)=>tx.set(r,{reserved:Math.max(0,(counts[i].data()?.reserved||0)-o.quantity)},{merge:true}))
    tx.update(ref,{status:'checkout_error',expiredAt:FieldValue.serverTimestamp()})
    if(o.customerId)tx.set(db.collection('customerEvents').doc(`gift-order:${o.orderId}`),{details:{...privateDetails(o),amountPaidCents:0,status:'checkout_error'}},{merge:true})
  })
}
export function validPaidSession(o, s, isTest = testMode()) {
  return Boolean(o && s && s.livemode === !isTest && s.mode === 'payment' && s.status === 'complete' && s.payment_status === 'paid' && s.currency === 'usd'
    && s.amount_total === o.quantity*PRICE && s.amount_subtotal === o.quantity*PRICE && s.client_reference_id === o.orderId
    && s.metadata?.mkg_gift_order === o.orderId && s.metadata?.mkg_campaign === PROMO && (!o.stripeSessionId || o.stripeSessionId === s.id))
}
export async function expireOrder(db,s,failed=false) {
  const id=s?.metadata?.mkg_gift_order
  if (!uuid.test(id||'') || s.metadata?.mkg_campaign!==PROMO || s.livemode!==!testMode() || (s.status!=='expired' && !(failed && s.status==='complete' && s.payment_status==='unpaid'))) return
  const {orders,limits}=collections(db), ref=orders.doc(id)
  await db.runTransaction(async tx=>{
    const snap=await tx.get(ref); if(!snap.exists) return
    const o=snap.data(); if(o.status!=='reserved'||(o.stripeSessionId&&o.stripeSessionId!==s.id))return
    const refs=o.limitKeys.map(k=>limits.doc(k)), counts=await Promise.all(refs.map(r=>tx.get(r)))
    refs.forEach((r,i)=>tx.set(r,{reserved:Math.max(0,(counts[i].data()?.reserved||0)-o.quantity)},{merge:true}))
    tx.update(ref,{status:failed?'payment_failed':'expired',expiredAt:FieldValue.serverTimestamp()})
    if(o.customerId)tx.set(db.collection('customerEvents').doc(`gift-order:${id}`),{details:{...privateDetails(o),amountPaidCents:0,status:failed?'payment_failed':'expired'}},{merge:true})
  })
}
export async function fulfillPaid(db, stripe, sessionId) {
  const session=await stripe.checkout.sessions.retrieve(sessionId), id=session.metadata?.mkg_gift_order
  if(!uuid.test(id||'') || session.metadata?.mkg_campaign!==PROMO) return {ignored:true}
  if(session.payment_status!=='paid') return {pending:true}
  const {orders,cards,limits}=collections(db), ref=orders.doc(id)
  const paymentIntentId=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id
  if(!paymentIntentId)throw new Error('Gift payment intent missing')
  const intent=await stripe.paymentIntents.retrieve(paymentIntentId,{expand:['latest_charge']})
  const charge=intent.latest_charge
  // A refund/dispute may have arrived before the checkout event. Never issue a spendable card in that case.
  const paymentNeedsReview=Boolean(!charge||typeof charge==='string'||charge.refunded||charge.disputed||charge.amount_refunded>0||intent.status!=='succeeded')
  const generated=Array.from({length:LIMIT},()=>randomBytes(24).toString('hex'))
  const order=await db.runTransaction(async tx=>{
    const snap=await tx.get(ref); if(!snap.exists)throw new Error('Gift order missing')
    const o=snap.data(); if(!validPaidSession(o,session))throw new Error('Gift payment did not match order')
    if(o.status==='review')return {...o,ignored:true}
    if(o.status==='paid')return paymentNeedsReview?{...o,ignored:true}:o
    if(o.status!=='reserved')throw new Error('Gift payment requires owner review')
    const refs=o.limitKeys.map(k=>limits.doc(k)), counts=await Promise.all(refs.map(r=>tx.get(r)))
    if(paymentNeedsReview){
      refs.forEach((r,i)=>tx.set(r,{reserved:Math.max(0,(counts[i].data()?.reserved||0)-o.quantity)},{merge:true}))
      tx.update(ref,{status:'review',paymentIntentId,reviewReason:'payment_requires_review',reviewAt:FieldValue.serverTimestamp()})
      if(o.customerId)tx.set(db.collection('leadAlerts').doc(`gift-review:${id}`),{alertType:'gift_card_payment_review',status:'new',customerId:o.customerId,source:'stripe',serviceType:'gift_card',createdAt:FieldValue.serverTimestamp()},{merge:true})
      return {...o,ignored:true}
    }
    if(counts.some(s=>(s.data()?.purchased||0)+o.quantity>LIMIT))throw new Error('Gift quantity requires owner review')
    const cardIds=generated.slice(0,o.quantity).map(hash)
    cardIds.forEach((cardId,i)=>tx.create(cards.doc(cardId),{orderId:id,code:generated[i],displayCode:generated[i].slice(-8).toUpperCase(),faceCents:VALUE,balanceCents:VALUE,status:'active',deliveryStatus:'pending',createdAt:FieldValue.serverTimestamp(),index:i+1}))
    refs.forEach((r,i)=>tx.set(r,{reserved:Math.max(0,(counts[i].data()?.reserved||0)-o.quantity),purchased:(counts[i].data()?.purchased||0)+o.quantity},{merge:true}))
    const paid={status:'paid',paidCents:o.quantity*PRICE,cardIds,stripeSessionId:session.id,paymentIntentId:typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id||'',paymentAt:FieldValue.serverTimestamp(),deliveryStatus:'pending'}
    tx.update(ref,paid)
    if(o.customerId){
      tx.set(db.collection('customerEvents').doc(`gift-paid:${id}`),{eventType:'gift_card_purchase',source:'christmas_gift_card',serviceType:'gift_card',customerId:o.customerId,details:{...privateDetails(o),status:'paid',provider:'stripe'},attribution:o.attribution,createdAt:FieldValue.serverTimestamp()})
      tx.set(db.collection('customerEvents').doc(`gift-order:${id}`),{details:{...privateDetails(o),status:'paid'}},{merge:true})
      tx.set(db.collection('customers').doc(o.customerId),{latestWebsiteEvent:`gift-paid:${id}`,updatedAt:FieldValue.serverTimestamp()},{merge:true})
      tx.set(db.collection('leadAlerts').doc(`gift-paid:${id}`),{alertType:'gift_card_purchase',status:'new',customerId:o.customerId,eventId:`gift-paid:${id}`,eventType:'gift_card_purchase',source:'christmas_gift_card',serviceType:'gift_card',notificationStatus:'pending',createdAt:FieldValue.serverTimestamp()})
    }
    return {...o,...paid}
  })
  if(order.ignored)return {ignored:true}
  await deliverOrder(db,order)
  return {paid:true}
}
export const cardLink = code => `${siteOrigin()}/gift-cards/redeem/#card=${code}`
export async function cardEmail(order, card) {
  const link=cardLink(card.code), name=order.recipientName||'', test=testMode(), qr=await QRCode.toBuffer(link,{type:'png',width:360,margin:4,errorCorrectionLevel:'M'})
  const greeting=name?`For ${escape(name)}`:'A gift for you'
  const text=`${test?'TEST — NOT REDEEMABLE\n':''}Miami Knife Guy — Give the Gift of Sharpness\n${name?`For ${name}\n`:''}From ${order.name}\n${order.message?order.message+'\n':''}$150 in sharpening value. Present your QR code to Miami Knife Guy or open ${link}. Card reference: ${card.displayCode}. Contact (305) 909-5773 to arrange sharpening.`
  const html=`<div style="max-width:560px;margin:auto;background:#070b10;color:#fff;padding:28px;font-family:Arial,sans-serif;border:2px solid #28d6c0;border-radius:20px;text-align:center"><p style="color:#8df9e0;letter-spacing:3px;font-size:12px">MIAMI KNIFE GUY · ${test?'TEST CARD':'CHRISTMAS GIFT CARD'}</p><h1 style="font-size:30px;margin:20px 0;color:#fff">Give the Gift of Sharpness</h1><p style="color:#f8d8e9">${greeting} · From ${escape(order.name)}</p><div style="padding:20px 8px;background:#142023;border:1px solid #54dcb0;border-radius:12px"><strong style="font-size:60px;color:#a0f9e2">$150</strong><p>IN SHARPENING VALUE</p></div>${order.message?`<p>${escape(order.message)}</p>`:''}<p><img src="cid:gift-qr" width="180" height="180" alt="Your unique gift-card QR code" style="background:white;padding:8px;border-radius:8px"></p><p>Present this QR when arranging your sharpening.</p><p><a href="${link}" style="display:inline-block;padding:14px 20px;background:#26d9cb;color:#071113;border-radius:8px;font-weight:bold;text-decoration:none">View gift card &amp; balance</a></p><p style="font-size:12px;color:#c3cbd1">Card reference ${escape(card.displayCode)} · (305) 909-5773<br>${test?'TEST, NOT REDEEMABLE':'For sharpening services. Keep this private until you give it.'}</p></div>`
  return {subject:`${test?'TEST — ':''}Your $150 Miami Knife Guy gift card`,to:[order.recipientEmail||order.email],text,html,attachments:[{filename:`MKG-Gift-${card.displayCode}.png`,content:qr.toString('base64'),content_id:'gift-qr'}]}
}
async function sendEmail(data,key){
  const apiKey=process.env.RESEND_API_KEY;if(!apiKey)throw new Error('Email delivery not configured')
  const from=process.env.GIFT_CARD_EMAIL_FROM||`Miami Knife Guy <bookings@${process.env.RESEND_EMAIL_DOMAIN||'miamiknifeguy.com'}>`
  const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({from,...data}),signal:AbortSignal.timeout(12000)})
  if(!res.ok)throw new Error(`Gift email delivery returned ${res.status}`)
  return (await res.json()).id
}
export async function deliverOrder(db,o,{resend=false}={}){
  const {orders,cards}=collections(db);if(o.status!=='paid')throw new GiftError('Payment has not been verified.',409)
  const refs=o.cardIds.map(id=>cards.doc(id))
  let failed=false
  for(const ref of refs){
    const snap=await ref.get(),c=snap.data();if(!c||c.status==='blocked')continue
    if(c.deliveryStatus==='sent'&&!resend)continue
    try{const data=await cardEmail(o,c);const msg=await sendEmail(data,`mkg-gift/${ref.id}/${resend?randomBytes(12).toString('hex'):'initial'}`);await ref.set({deliveryStatus:'sent',emailId:msg,deliveredAt:FieldValue.serverTimestamp()},{merge:true})}
    catch{failed=true;await ref.set({deliveryStatus:'failed',deliveryAttemptAt:FieldValue.serverTimestamp()},{merge:true})}
  }
  if(o.recipientEmail&&o.recipientEmail!==o.email&&!o.buyerReceiptSent){
    try{await sendEmail({to:[o.email],subject:'Miami Knife Guy gift card order confirmation',text:`Thank you, ${o.name}. Your ${o.quantity} gift card(s), totaling $${o.quantity*PRICE/100} paid and $${o.quantity*VALUE/100} in sharpening value, will be emailed to the recipient you selected. Order ${o.orderId}.`},`mkg-gift/${o.orderId}/buyer-receipt`); await orders.doc(o.orderId).set({buyerReceiptSent:true},{merge:true})}catch{failed=true}
  }
  await orders.doc(o.orderId).set({deliveryStatus:failed?'failed':'sent',deliveryUpdatedAt:FieldValue.serverTimestamp()},{merge:true})
  if(o.customerId) await db.collection('leadAlerts').doc(`gift-paid:${o.orderId}`).set({notificationStatus:failed?'failed':'sent'},{merge:true})
  if(failed)throw new Error('One or more gift card emails need retry')
}
export function tokenMatches(o,token){ if(!o||!secret.test(token||'')||!(/^[0-9a-f]{64}$/i.test(o.statusHash||'')))return false;return timingSafeEqual(Buffer.from(o.statusHash,'hex'),Buffer.from(hash(token),'hex')) }
export async function checkOrder(db,stripe,id,key){
  if(!uuid.test(id||''))throw new GiftError('Order not found.',404)
  const ref=collections(db).orders.doc(id);let o=(await ref.get()).data();if(!tokenMatches(o,key))throw new GiftError('Order not found.',404)
  if(o.status==='reserved'&&o.stripeSessionId){const s=await stripe.checkout.sessions.retrieve(o.stripeSessionId);if(s.payment_status==='paid'){try{await fulfillPaid(db,stripe,s.id)}catch{/* webhook retries delivery */}o=(await ref.get()).data()}else if(s.status==='expired'){await expireOrder(db,s);o=(await ref.get()).data()}}
  return {status:o.status,deliveryStatus:o.deliveryStatus||'pending',quantity:o.quantity,paidCents:o.paidCents||0,valueCents:o.valueCents}
}
export async function publicCard(db,code){
  if(!secret.test(code||''))throw new GiftError('Gift card not found.',404)
  const c=(await collections(db).cards.doc(hash(code)).get()).data();if(!c)throw new GiftError('Gift card not found.',404)
  return {displayCode:c.displayCode,faceCents:c.faceCents,balanceCents:c.status==='active'?c.balanceCents:0,status:c.status,test:testMode()}
}
export async function redeem(db,{code,amountCents,actionId},uid){
  if(!secret.test(code||'')||!uuid.test(actionId||'')||!Number.isInteger(amountCents)||amountCents<=0||amountCents>VALUE)throw new GiftError('Enter a valid gift card and sharpening amount.')
  const {cards,orders,uses}=collections(db),ref=cards.doc(hash(code)),use=uses.doc(actionId)
  return db.runTransaction(async tx=>{
    const [c,u]=await Promise.all([tx.get(ref),tx.get(use)]);if(u.exists){if(u.data().cardId!==ref.id||u.data().amountCents!==amountCents)throw new GiftError('This redemption reference was already used.',409);return {balanceCents:u.data().balanceCents}}
    if(!c.exists||c.data().status!=='active'||c.data().balanceCents<amountCents)throw new GiftError('Card is not active or has insufficient balance.',409)
    const card=c.data(),balanceCents=card.balanceCents-amountCents,order=(await tx.get(orders.doc(card.orderId))).data()
    if(order?.status!=='paid')throw new GiftError('Order is not eligible for redemption.',409)
    tx.update(ref,{balanceCents,status:balanceCents?'active':'used',lastRedeemedAt:FieldValue.serverTimestamp()});tx.create(use,{cardId:ref.id,orderId:card.orderId,amountCents,balanceCents,redeemedBy:uid,createdAt:FieldValue.serverTimestamp()})
    if(order.customerId)tx.create(db.collection('customerEvents').doc(`gift-redeem:${actionId}`),{eventType:'gift_card_redemption',source:'growth_engine',serviceType:'gift_card',customerId:order.customerId,details:{orderId:card.orderId,displayCode:card.displayCode,amountCents,balanceCents},createdAt:FieldValue.serverTimestamp()})
    return {balanceCents}
  })
}
