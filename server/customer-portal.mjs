import { createHash, randomBytes } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { sendLeadNotification } from '../api/website-intake.js'

export const SESSION_MS = 30 * 24 * 60 * 60 * 1000
export const hash = value => createHash('sha256').update(value).digest('hex')
export const phoneE164 = value => {
  const digits = typeof value === 'string' ? value.replace(/\D/g, '') : ''
  return /^1[2-9]\d{9}$/.test(digits) ? '+' + digits : /^[2-9]\d{9}$/.test(digits) ? '+1' + digits : ''
}
// eslint-disable-next-line no-control-regex -- sanitize control characters in customer input
const clean = (value, max = 160) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : ''
const money = value => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) / 100 : null
const date = value => typeof value === 'string' ? value.slice(0, 10) : value?.toDate?.()?.toISOString().slice(0, 10) || ''
const dateMs = value => value?.toMillis?.() || 0
const docs = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }))
const sortDocs = snap => docs(snap).sort((a,b) => dateMs(b.createdAt)-dateMs(a.createdAt))
const fields = ['complete','invoiced','paid','follow_up']
const serviceTypes = new Set(['Private consultation','Sharpening','Knife repair & restoration','Miami Knife Club inquiry','First knife free inquiry'])
const requestStatuses = { new:'Requested', contacted:'Contacted', scheduled:'Scheduled', closed:'Closed' }
export class PortalError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

export function publicService(row) {
  if (!fields.includes(row.status)) return null
  return { date: date(row.serviceDate || row.createdAt), status: row.status === 'paid' ? 'Paid' : 'Completed',
    bladeCount: Math.max(0,Math.min(10000,Number(row.bladeCount)||0)), total: money(row.total),
    items: Array.isArray(row.lineItems) ? row.lineItems.slice(0,30).map(item => ({ description: clean(item.description || item.type,100), qty: Number(item.qty)||0 })) : [] }
}
export function publicReward(row) {
  return { type: clean(row.type,70), amount: money(row.amount), status: ['pending','issued','redeemed','expired'].includes(row.status) ? row.status : 'pending', date:date(row.createdAt) }
}
export function publicKnife(row) {
  return { id:row.id, name:clean(row.name,100), maker:clean(row.maker,100), notes:clean(row.notes,500), careNote:clean(row.careNote,500), updated:date(row.updatedAt) }
}
export async function findCandidates(db, phone) {
  const ten=phone.slice(2), a=ten.slice(0,3), b=ten.slice(3,6), c=ten.slice(6)
  const values=[ten,phone,phone.slice(1),`(${a}) ${b}-${c}`,`${a}-${b}-${c}`,`${a} ${b} ${c}`,`${a}.${b}.${c}`,`+1 ${a} ${b} ${c}`]
  const matches = await Promise.all([
    db.collection('customers').where('normalizedPhone','in',[ten,phone,phone.slice(1)]).limit(11).get(),
    db.collection('customers').where('phone','in',values).limit(11).get()
  ])
  return [...new Set(matches.flatMap(s => s.docs.filter(d => {
    const v=d.data(); return phoneE164(v.phone || v.normalizedPhone)===phone
  }).map(d=>d.id)))].slice(0,20)
}

export async function signIn(db, phoneValue, referralValue, now=Date.now()) {
  // This entry point may ONLY be invoked by the verified website server AFTER
  // a successful Twilio Verify check. Never forward this action from the browser.
  const phone=phoneE164(phoneValue)
  if(!phone) throw new PortalError('Enter a valid US mobile number.')
  const accountId=hash('mkg-portal-phone-v1:'+phone)
  const accountRef=db.collection('portalAccounts').doc(accountId)
  const token=randomBytes(32).toString('hex')
  const sessionRef=db.collection('portalSessions').doc(hash(token))
  const candidateIds=await findCandidates(db,phone)
  const referral=typeof referralValue==='string' && /^[A-Z0-9]{6,24}$/i.test(referralValue) ? referralValue.toUpperCase() : ''
  const proposedRef=db.collection('customers').doc()
  const refCode=randomBytes(9).toString('hex').toUpperCase()
  await db.runTransaction(async tx=>{
    const existing=await tx.get(accountRef)
    let account=existing.exists?existing.data():null
    if(account?.disabled)throw new PortalError('Please contact MKG for assistance with your account.',403)
    if(!account){
      // Only a unique candidate receives new requests; historical details stay
      // locked until staff verify the existing relationship. Ambiguity creates
      // a provisional record, never chooses one of several records silently.
      const customerId=candidateIds.length===1?candidateIds[0]:proposedRef.id
      account={customerId,phone,firstName:'',lastName:'',historyApproved:candidateIds.length===0,
        candidateIds,referralCode:refCode,referral,registered:false,createdAt:FieldValue.serverTimestamp(),lastVerifiedAtMs:now}
      if(candidateIds.length!==1)tx.create(proposedRef,{phone:phone.slice(2),normalizedPhone:phone.slice(2),firstName:'',lastName:'',
        status:'prospect',leadSource:'private_customer_portal',referralCode:refCode,rewardsBalance:0,membershipTier:'standard',
        marketingConsent:false,createdAt:FieldValue.serverTimestamp(),lastActivity:FieldValue.serverTimestamp()})
      tx.create(accountRef,account)
    }else tx.update(accountRef,{lastVerifiedAtMs:now})
    tx.create(sessionRef,{accountId,expiresAtMs:now+SESSION_MS,expiresAt:new Date(now+SESSION_MS),createdAt:FieldValue.serverTimestamp(),createdAtMs:now})
  })
  return { token, expiresIn:Math.floor(SESSION_MS/1000) }
}

export async function authenticate(db, token, now=Date.now()) {
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw new PortalError('Please sign in.',401)
  const sessionRef=db.collection('portalSessions').doc(hash(token))
  const session=await sessionRef.get()
  const data=session.data()
  if(!data || data.expiresAtMs<=now || typeof data.accountId!=='string')throw new PortalError('Please sign in again.',401)
  const accountRef=db.collection('portalAccounts').doc(data.accountId)
  const account=(await accountRef.get()).data()
  if(!account || account.disabled || (account.revokedAtMs && (data.createdAtMs||0)<=account.revokedAtMs))throw new PortalError('Please contact MKG to access your account.',401)
  return {accountId:data.accountId,accountRef,account,sessionRef}
}
export async function register(db, auth, input){
  if(auth.account.registered) return {saved:true}
  const firstName=clean(input.firstName,60),lastName=clean(input.lastName,60)
  if(!firstName)throw new PortalError('Enter your first name.')
  const customerRef=db.collection('customers').doc(auth.account.customerId)
  const referredBy=auth.account.referral
  const matches=referredBy?await db.collection('customers').where('referralCode','==',referredBy).limit(2).get():null
  const referrer=matches?.size===1?matches.docs[0]:null
  const registrationId='portal-registration-'+auth.accountId
  await db.runTransaction(async tx=>{
    const [accountSnap,customerSnap]=await Promise.all([tx.get(auth.accountRef),tx.get(customerRef)])
    const account=accountSnap.data()
    if(!account||account.disabled)throw new PortalError('Please contact MKG.',403)
    if(account.registered)return
    if(account.customerId!==customerRef.id)throw new PortalError('Account updated. Please try again.',409)
    tx.update(auth.accountRef,{firstName,lastName,registered:true,marketingConsent:input.marketingConsent===true,registeredAt:FieldValue.serverTimestamp()})
    if(account.candidateIds?.length===0&&customerSnap.exists)tx.update(customerRef,{firstName,lastName,name:[firstName,lastName].filter(Boolean).join(' '),contactName:[firstName,lastName].filter(Boolean).join(' '),
      marketingConsent:input.marketingConsent===true,lastActivity:FieldValue.serverTimestamp()})
    // Legacy customer details are not overwritten by a newly verified visitor.
    tx.create(db.collection('customerEvents').doc(registrationId),{customerId:account.customerId,eventType:'customer_created',source:'private_customer_portal',contact:{name:[firstName,lastName].filter(Boolean).join(' '),phone:account.phone},details:{requestSummary:'Verified portal registration',historyReviewNeeded:!account.historyApproved},createdAt:FieldValue.serverTimestamp()})
    tx.create(db.collection('leadAlerts').doc(registrationId),{customerId:account.customerId,status:'new',alertType:'portal_registration',eventId:registrationId,source:'private_customer_portal',createdAt:FieldValue.serverTimestamp()})
    if(referrer&&referrer.id!==account.customerId&&account.candidateIds?.length===0&&phoneE164(referrer.data().phone)!==account.phone){
      tx.create(db.collection('referrals').doc(registrationId),{referringCustomerId:referrer.id,referredCustomerId:account.customerId,referralCode:referredBy,referralSource:'private_customer_portal',status:'pending',referralRewardIssued:false,createdAt:FieldValue.serverTimestamp()})
      // Staff determines reward eligibility after completed service. Do not
      // create a financial credit or grant a free service at registration.
    }
  })
  return {saved:true}
}
export async function dashboard(db,auth) {
  const {account,accountId}=auth
  const safe={firstName:clean(account.firstName,60),lastName:clean(account.lastName,60),phone:account.phone.slice(0,2)+' ••• ••• '+account.phone.slice(-4),registered:!!account.registered,
    historyPending:!account.historyApproved,marketingConsent:!!account.marketingConsent,requests:[],services:[],rewards:[],rewardBalance:null,referralCode:null,
    knives:[],nextFollowUp:'',membership:'standard'}
  if(!account.registered)return safe
  const [requests,knives]=await Promise.all([
    db.collection('portalRequests').where('accountId','==',accountId).limit(200).get(),
    db.collection('portalKnives').where('accountId','==',accountId).limit(100).get()
  ])
  safe.knives=sortDocs(knives).filter(r=>!r.archived).map(publicKnife)
  safe.requests=await Promise.all(sortDocs(requests).slice(0,40).map(async r=>{
    const alert=(await db.collection('leadAlerts').doc(r.id).get()).data()
    return {id:r.id,service:clean(r.service,100),date:date(r.createdAt),status:requestStatuses[alert?.status]||'Requested',knifeCount:r.knifeCount||null}
  }))
  if(account.historyApproved){
    const [customer,services,rewards]=await Promise.all([
      db.collection('customers').doc(account.customerId).get(),
      db.collection('serviceRecords').where('customerId','==',account.customerId).limit(300).get(),
      db.collection('rewardLedger').where('customerId','==',account.customerId).limit(300).get()
    ])
    const c=customer.data()||{}
    safe.services=sortDocs(services).map(publicService).filter(Boolean).slice(0,40)
    safe.rewards=sortDocs(rewards).map(publicReward).slice(0,40)
    safe.rewardBalance=money(c.rewardsBalance)
    safe.nextFollowUp=date(c.nextFollowUpDate)
    safe.membership=clean(c.membershipTier,40)||'standard'
    if(typeof c.referralCode==='string'&&/^[A-Z0-9]{6,24}$/i.test(c.referralCode))safe.referralCode=c.referralCode
  }
  return safe
}
export async function requestService(db,auth,input,notify=sendLeadNotification){
  if(!auth.account.registered)throw new PortalError('Complete your account first.',403)
  if(!serviceTypes.has(input.service))throw new PortalError('Choose a service.')
  if(typeof input.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(input.requestId))throw new PortalError('Invalid request.')
  const id='portal-'+hash(auth.accountId+':'+input.requestId).slice(0,40)
  const requestRef=db.collection('portalRequests').doc(id)
  const eventRef=db.collection('customerEvents').doc(id)
  const alertRef=db.collection('leadAlerts').doc(id)
  const knifeCount=input.knifeCount===''||input.knifeCount==null?null:Number(input.knifeCount)
  if(knifeCount!==null&&(!Number.isInteger(knifeCount)||knifeCount<1||knifeCount>500))throw new PortalError('Enter a knife count between 1 and 500.')
  const notes=clean(input.notes,1500),handoff=['Drop-off','Pickup & return','Not sure'].includes(input.handoff)?input.handoff:'Not sure'
  const contact={name:[auth.account.firstName,auth.account.lastName].filter(Boolean).join(' '),phone:auth.account.phone}
  const details={requestSummary:input.service,knifeCount,notes,handoff}
  const event={eventId:id,eventType:'booking_request',source:'private_customer_portal',serviceType:input.service,contact,details}
  const saved=await db.runTransaction(async tx=>{
    if((await tx.get(requestRef)).exists)return false
    const account=(await tx.get(auth.accountRef)).data()
    if(!account||account.disabled||!account.registered||account.customerId!==auth.account.customerId)throw new PortalError('Please refresh your account.',409)
    // A small transactional hourly cap prevents repeated requests/notifications.
    const bucket=db.collection('portalRequestLimits').doc(hash(auth.accountId+Math.floor(Date.now()/3600000)))
    const count=(await tx.get(bucket)).data()?.count||0
    if(count>=8)throw new PortalError('You have several open requests. Please contact MKG.',429)
    tx.set(bucket,{count:count+1,expiresAtMs:Date.now()+7200000,expiresAt:new Date(Date.now()+7200000)})
    const createdAt=FieldValue.serverTimestamp()
    tx.create(requestRef,{accountId:auth.accountId,customerId:account.customerId,service:input.service,knifeCount,notes,handoff,createdAt})
    tx.create(eventRef,{...event,customerId:account.customerId,createdAt})
    tx.create(alertRef,{customerId:account.customerId,status:'new',eventId:id,alertType:'website_lead',eventType:'booking_request',source:'private_customer_portal',serviceType:input.service,notificationStatus:'pending',createdAt})
    tx.update(db.collection('customers').doc(account.customerId),{lastActivity:createdAt,latestServiceType:input.service})
    return true
  })
  if(saved)try{
    const notice=await notify(event,auth.account.customerId)
    await alertRef.set({notificationStatus:notice.sent?'sent':'unconfigured'},{merge:true})
  }catch{await alertRef.set({notificationStatus:'failed'},{merge:true}).catch(()=>{})}
  return {saved:true,duplicate:!saved}
}
export async function saveKnife(db,auth,input){
  if(!auth.account.registered)throw new PortalError('Complete your account first.',403)
  const name=clean(input.name,100),maker=clean(input.maker,100),notes=clean(input.notes,500)
  if(!name)throw new PortalError('Enter a knife name.')
  const id=typeof input.id==='string'&&/^[a-f0-9]{40}$/.test(input.id)?input.id:null
  if(!id&&(!input.requestId||!/^[a-f0-9-]{36}$/i.test(input.requestId)))throw new PortalError('Invalid inventory request.')
  const ref=db.collection('portalKnives').doc(id||hash(auth.accountId+':'+input.requestId).slice(0,40))
  await db.runTransaction(async tx=>{
    const existing=await tx.get(ref)
    if(existing.exists&&existing.data().accountId!==auth.accountId)throw new PortalError('Knife not found.',404)
    if(id&&!existing.exists)throw new PortalError('Knife not found.',404)
    if(!existing.exists){
      const all=await tx.get(db.collection('portalKnives').where('accountId','==',auth.accountId).limit(100))
      if(all.size>=100)throw new PortalError('Your inventory is full.',409)
    }
    if(existing.exists&&existing.data().archived)throw new PortalError('Knife not found.',404)
    tx.set(ref,{accountId:auth.accountId,name,maker,notes,updatedAt:FieldValue.serverTimestamp(),...(!existing.exists?{createdAt:FieldValue.serverTimestamp()}: {})},{merge:true})
  })
  return {saved:true}
}
