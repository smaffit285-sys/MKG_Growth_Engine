import { verifyVercelOidcToken } from '@vercel/oidc'
import { database, oidcVerificationOptions } from './website-intake.js'
import { authenticate, dashboard, PortalError, register, requestService, saveKnife } from '../server/customer-portal.mjs'
import { beginVerification, finishVerification, verificationProvider } from '../server/portal-verification.mjs'

export function createPortalHandler({getDatabase=database,verifyToken=verifyVercelOidcToken,enabled=()=>process.env.MKG_PORTAL_ENABLED==='true',notify,provider=verificationProvider,environment=()=>process.env.MKG_PORTAL_WEBSITE_ENVIRONMENT||'production'}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'})
    if(!enabled())return res.status(503).json({error:'Private access is not available yet.'})
    try{
      const oidc=String(req.headers?.authorization||'').replace(/^Bearer\s+/i,'')
      if(!oidc)return res.status(401).json({error:'Unauthorized'})
      try{await verifyToken(oidc,{...oidcVerificationOptions(),environment:[environment()]})}catch{return res.status(401).json({error:'Unauthorized'})}
      const raw=typeof req.body==='string'?JSON.parse(req.body):req.body
      if(!raw||typeof raw!=='object'||Array.isArray(raw)||JSON.stringify(raw).length>12000)return res.status(400).json({error:'Invalid request'})
      const db=await getDatabase()
      if(raw.action==='begin')return res.status(200).json(await beginVerification(db,provider(),raw))
      if(raw.action==='verify')return res.status(200).json(await finishVerification(db,provider(),raw.challenge,raw.code))
      const auth=await authenticate(db,raw.session)
      if(raw.action==='session')return res.status(200).json({signedIn:true})
      if(raw.action==='logout'){await auth.sessionRef.delete();return res.status(200).json({signedOut:true})}
      if(raw.action==='register')return res.status(200).json(await register(db,auth,raw))
      if(raw.action==='dashboard')return res.status(200).json(await dashboard(db,auth))
      if(raw.action==='request')return res.status(200).json(await requestService(db,auth,raw,notify))
      if(raw.action==='knife')return res.status(200).json(await saveKnife(db,auth,raw))
      return res.status(400).json({error:'Unknown action'})
    }catch(error){
      if(error instanceof PortalError)return res.status(error.status).json({error:error.message})
      console.error('Portal API request failed',error?.name)
      return res.status(503).json({error:'Private access is temporarily unavailable. Please try again.'})
    }
  }
}
export default createPortalHandler()
