import { getAuth } from 'firebase-admin/auth'
import { verifyVercelOidcToken } from '@vercel/oidc'
import { database, oidcVerificationOptions } from './website-intake.js'
import { configured, gateway, createCheckout, checkOrder, publicCard, redeem, deliverOrder, collections, testMode, END, GiftError } from '../server/gift-cards.mjs'

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Robots-Tag','noindex')
  if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed'})
  const token=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'')
  if(!token)return res.status(401).json({error:'Unauthorized'})
  let body={}
  try{if(Number(req.headers['content-length']||0)>20000)return res.status(413).json({error:'Request too large'});body=req.method==='GET'?{action:'list'}:typeof req.body==='string'?JSON.parse(req.body):req.body||{}}
  catch{return res.status(400).json({error:'Invalid request'})}
  const action=body.action
  try{
    if(['config','checkout','status','lookup'].includes(action)){
      try{await verifyVercelOidcToken(token,oidcVerificationOptions())}catch{return res.status(401).json({error:'Unauthorized'})}
      if(action==='config')return res.status(200).json({enabled:configured()&&Date.now()<END,test:testMode(),endsAt:END})
      const db=await database()
      if(action==='checkout')return res.status(200).json(await createCheckout(db,gateway(),body))
      if(action==='status')return res.status(200).json(await checkOrder(db,gateway(),body.orderId,body.key))
      return res.status(200).json(await publicCard(db,body.code))
    }
    const db=await database()
    let identity
    try{identity=await getAuth().verifyIdToken(token)}catch{return res.status(401).json({error:'Sign in again.'})}
    const staff=await db.collection('staffUsers').doc(identity.uid).get()
    if(!staff.exists||!['owner','admin'].includes(staff.data().role))return res.status(403).json({error:'Owner or admin access is required.'})
    const {orders,cards}=collections(db)
    if(action==='list'){
      const snapshot=await orders.orderBy('createdMs','desc').limit(150).get()
      const results=await Promise.all(snapshot.docs.map(async d=>{
        const o=d.data(), items=await Promise.all((o.cardIds||[]).map(async id=>{const c=(await cards.doc(id).get()).data();return c?{code:c.code,displayCode:c.displayCode,faceCents:c.faceCents,balanceCents:c.balanceCents,status:c.status,deliveryStatus:c.deliveryStatus}:null}))
        const {statusHash,fingerprint,limitKeys,...safe}=o
        return {...safe,cards:items.filter(Boolean)}
      }))
      return res.status(200).json({orders:results,test:testMode(),checkoutEnabled:configured()&&Date.now()<END})
    }
    if(action==='redeem')return res.status(200).json(await redeem(db,body,identity.uid))
    if(action==='resend'){
      if(!/^[a-f0-9-]{36}$/i.test(body.orderId||''))throw new GiftError('Choose a saved order.')
      const o=(await orders.doc(body.orderId).get()).data()
      if(!o||o.status!=='paid')throw new GiftError('This order is not paid.',409)
      await deliverOrder(db,o,{resend:true});return res.status(200).json({sent:true})
    }
    return res.status(400).json({error:'Invalid action'})
  }catch(error){if(error instanceof GiftError)return res.status(error.status).json({error:error.message});console.error('Gift card action failed',action,error?.type||error?.name);return res.status(503).json({error:'Gift card service is temporarily unavailable. Please try again or contact MKG.'})}
}
