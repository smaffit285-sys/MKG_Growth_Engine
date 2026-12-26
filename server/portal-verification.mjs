import { randomBytes } from 'node:crypto'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { URLSearchParams } from 'node:url'
import { hash, phoneE164, PortalError, signIn } from './customer-portal.mjs'

export function verifyConfigured(env=process.env){
  return /^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID||'') && !!env.TWILIO_AUTH_TOKEN &&
    /^VA[a-f0-9]{32}$/i.test(env.TWILIO_VERIFY_SERVICE_SID||'')
}
export function verificationProvider(env=process.env){
  if(!verifyConfigured(env))throw new PortalError('Private access is not available yet.',503)
  const base='https://verify.twilio.com/v2/Services/'+env.TWILIO_VERIFY_SERVICE_SID+'/'
  const post=async(resource,body)=>{
    const response=await globalThis.fetch(base+resource,{method:'POST',redirect:'error',signal:globalThis.AbortSignal.timeout(10000),
      headers:{Authorization:'Basic '+Buffer.from(env.TWILIO_ACCOUNT_SID+':'+env.TWILIO_AUTH_TOKEN).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams(body)})
    if(!response.ok)throw new PortalError(resource==='VerificationCheck'?'The code could not be verified. Check it or request a new code.':'Unable to send the code. Please try again.',resource==='VerificationCheck'?400:503)
    return response.json()
  }
  return {start:phone=>post('Verifications',{To:phone,Channel:'sms'}),check:(sid,code)=>post('VerificationCheck',{VerificationSid:sid,Code:code})}
}
const challengeRef=(db,token)=>db.collection('portalChallenges').doc(hash(token))
export async function beginVerification(db,provider,input,now=Date.now()){
  const phone=phoneE164(input.phone)
  if(!phone)throw new PortalError('Enter a valid US mobile number.')
  const ip=typeof input.ip==='string'?input.ip.slice(0,100):'unknown'
  const referral=typeof input.referral==='string'&&/^[A-Z0-9]{6,24}$/i.test(input.referral)?input.referral.toUpperCase():''
  // Independent durable hourly limits, with bounded persisted records. No raw
  // IP or mobile numbers appear in bucket document IDs.
  const limits=[['phone:'+phone,4],['ip:'+ip,12],['global',100]]
  const refs=limits.map(([key])=>db.collection('portalVerificationLimits').doc(hash(key)))
  await db.runTransaction(async tx=>{
    const snaps=await Promise.all(refs.map(ref=>tx.get(ref)))
    const values=snaps.map(s=>s.data())
    const counts=values.map(v=>v&&v.expiresAtMs>now?v.count:0)
    if(counts.some((n,i)=>n>=limits[i][1]))throw new PortalError('Please wait before requesting another code.',429)
    for(let i=0;i<refs.length;i++)tx.set(refs[i],{count:counts[i]+1,expiresAtMs:values[i]?.expiresAtMs>now?values[i].expiresAtMs:now+3600000,expiresAt:new Date(values[i]?.expiresAtMs>now?values[i].expiresAtMs:now+3600000)})
  })
  const result=await provider.start(phone)
  if(result?.status!=='pending'||typeof result.sid!=='string')throw new PortalError('Unable to send the code. Please try again.',503)
  const challenge=randomBytes(32).toString('hex')
  await challengeRef(db,challenge).set({phone,referral,verificationSid:result.sid,expiresAtMs:now+600000,expiresAt:new Date(now+600000),attempts:0,lockUntilMs:0})
  return {sent:true,challenge}
}
export async function finishVerification(db,provider,token,code,now=Date.now()){
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||typeof code!=='string'||!/^\d{4,10}$/.test(code))throw new PortalError('Request a new verification code.',401)
  const ref=challengeRef(db,token),lock=randomBytes(16).toString('hex')
  const record=await db.runTransaction(async tx=>{
    const r=(await tx.get(ref)).data()
    if(!r||r.expiresAtMs<=now)throw new PortalError('The code expired. Request a new one.',401)
    if(r.attempts>=5)throw new PortalError('Too many attempts. Request a new code.',429)
    if(r.lockUntilMs>now)throw new PortalError('Please wait and try again.',429)
    tx.update(ref,{attempts:r.attempts+1,lockUntilMs:now+30000,lock})
    return r
  })
  try{
    const checked=await provider.check(record.verificationSid,code)
    if(checked?.status!=='approved'||(checked.to&&checked.to!==record.phone))throw new PortalError('The code did not match. Try again.',400)
    await db.runTransaction(async tx=>{
      const r=(await tx.get(ref)).data()
      if(!r||r.lock!==lock||r.expiresAtMs<=now)throw new PortalError('Request a new verification code.',401)
      tx.delete(ref)
    })
    // Session creation is internal only, after approved, single-use verification.
    return await signIn(db,record.phone,record.referral,now)
  }finally{
    await db.runTransaction(async tx=>{
      const r=(await tx.get(ref)).data()
      if(r?.lock===lock)tx.update(ref,{lockUntilMs:0,lock:''})
    }).catch(()=>{})
  }
}
