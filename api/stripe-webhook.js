import { database } from './website-intake.js'
import { gateway, fulfillPaid, expireOrder, testMode, PROMO, collections } from '../server/gift-cards.mjs'
import { FieldValue } from 'firebase-admin/firestore'

const eventTypes=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','charge.refunded','charge.dispute.created'])
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}})
export default {async fetch(request){
  if(request.method!=='POST')return reply({error:'Method not allowed'},405)
  if(!process.env.STRIPE_WEBHOOK_SECRET)return reply({error:'Webhook not configured'},503)
  let event,stripe
  try{
    if(Number(request.headers.get('content-length')||0)>1000000)return reply({error:'Payload too large'},413)
    stripe=gateway()
    const raw=Buffer.from(await request.arrayBuffer())
    if(raw.length>1000000)return reply({error:'Payload too large'},413)
    event=stripe.webhooks.constructEvent(raw,request.headers.get('stripe-signature'),process.env.STRIPE_WEBHOOK_SECRET)
  }catch{return reply({error:'Invalid webhook signature'},400)}
  if(event.livemode!==!testMode()||!eventTypes.has(event.type))return reply({received:true})
  try{
    const db=await database(),object=event.data.object
    if(event.type.startsWith('checkout.session.')){
      if(object.metadata?.mkg_campaign!==PROMO)return reply({received:true})
      if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))await fulfillPaid(db,stripe,object.id)
      else {const fresh=await stripe.checkout.sessions.retrieve(object.id);if(fresh.payment_status==='paid')await fulfillPaid(db,stripe,object.id);else await expireOrder(db,fresh,event.type==='checkout.session.async_payment_failed')}
    }else{
      // Any verified refund or dispute holds affected gift cards for staff reconciliation.
      const charge=event.type==='charge.refunded'?await stripe.charges.retrieve(object.id):await stripe.charges.retrieve(typeof object.charge==='string'?object.charge:object.charge.id)
      const pi=typeof charge.payment_intent==='string'?charge.payment_intent:charge.payment_intent?.id
      if(pi){
        const {orders,cards}=collections(db),matches=await orders.where('paymentIntentId','==',pi).limit(1).get()
        if(!matches.empty){const ref=matches.docs[0].ref;await db.runTransaction(async tx=>{
          const order=(await tx.get(ref)).data();if(!order||!['paid','review'].includes(order.status))return
          tx.update(ref,{status:'review',reviewReason:event.type,reviewAt:FieldValue.serverTimestamp()})
          for(const id of order.cardIds||[])tx.update(cards.doc(id),{status:'blocked'})
          if(order.customerId)tx.set(db.collection('leadAlerts').doc(`gift-review:${order.orderId}`),{alertType:'gift_card_payment_review',status:'new',customerId:order.customerId,eventType:event.type,source:'stripe',serviceType:'gift_card',createdAt:FieldValue.serverTimestamp()},{merge:true})
        })}
      }
    }
    return reply({received:true})
  }catch(error){console.error('Gift payment webhook requires retry',event.type,error?.name);return reply({error:'Fulfillment will retry'},500)}
}}
