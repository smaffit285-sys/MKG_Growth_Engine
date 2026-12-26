import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { createPortalHandler } from '../api/customer-portal.js'
import { hash, SESSION_MS, publicService } from '../server/customer-portal.mjs'

function memoryDb(){
  const rows=new Map();let sequence=0
  function snapshot(path){return {id:path.split('/')[1],exists:rows.has(path),data:()=>rows.get(path)}}
  function collection(name){
    function doc(id='customer-'+ ++sequence){
      const path=name+'/'+id
      return {id,path,get:async()=>snapshot(path),set:async(value,options)=>{rows.set(path,options?.merge?{...rows.get(path),...value}:value)},delete:async()=>rows.delete(path)}
    }
    function query(field,op,value,max=Infinity){
      return {limit:n=>query(field,op,value,n),get:async()=>{
        const docs=[...rows.entries()].filter(([key,row])=>key.startsWith(name+'/')&&(op==='in'?value.includes(row[field]):row[field]===value)).slice(0,max).map(([k])=>snapshot(k))
        return {docs,size:docs.length,empty:!docs.length}
      }}
    }
    return {doc,where:query}
  }
  return {rows,collection,async runTransaction(cb){
    const ops=[]
    const r=await cb({
      get:ref=>ref.get(),create:(ref,value)=>ops.push(()=>{assert(!rows.has(ref.path),'duplicate create');rows.set(ref.path,value)}),
      set:(ref,value,opts)=>ops.push(()=>rows.set(ref.path,opts?.merge?{...rows.get(ref.path),...value}:value)),
      update:(ref,value)=>ops.push(()=>{assert(rows.has(ref.path),'missing update');rows.set(ref.path,{...rows.get(ref.path),...value})}),
      delete:ref=>ops.push(()=>rows.delete(ref.path))
    })
    ops.forEach(fn=>fn());return r
  }}
}
function setup(){
  const db=memoryDb();let sent=0,notified=0;const phones=new Map()
  const handler=createPortalHandler({getDatabase:async()=>db,enabled:()=>true,verifyToken:async(token,options)=>{assert.equal(token,'trusted-site');assert.deepEqual(options.environment,['production'])},provider:()=>({
    start:async phone=>{const sid='verify-'+ ++sent;phones.set(sid,phone);return {sid,status:'pending'}},
    check:async(sid,code)=>({status:code==='246810'?'approved':'pending',to:phones.get(sid)})
  }),notify:async()=>{notified++;return {sent:true}}})
  async function call(body,token='trusted-site'){
    const r={code:200,setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}}
    await handler({method:'POST',headers:{authorization:'Bearer '+token},body},r);return r
  }
  async function login(phone,referral=''){
    const b=await call({action:'begin',phone,ip:'test',referral});assert.equal(b.code,200)
    const v=await call({action:'verify',challenge:b.body.challenge,code:'246810'});assert.equal(v.code,200)
    return v.body.token
  }
  return {db,call,login,sent:()=>sent,notified:()=>notified}
}
test('OIDC-only gateway, no direct session minting, and one-time verification',async()=>{
  const {call,db}=setup()
  assert.equal((await call({action:'begin',phone:'3055550142'},'public')).code,401)
  assert.equal((await call({action:'signIn',phone:'3055550142'})).code,401)
  const b=await call({action:'begin',phone:'(305) 555-0142',ip:'test'})
  assert.equal(b.code,200);assert.match(b.body.challenge,/^[a-f0-9]{64}$/)
  const wrong=await call({action:'verify',challenge:b.body.challenge,code:'123456'});assert.equal(wrong.code,400)
  const ok=await call({action:'verify',challenge:b.body.challenge,code:'246810'});assert.equal(ok.code,200)
  assert(!db.rows.has('portalSessions/'+ok.body.token));assert(db.rows.has('portalSessions/'+hash(ok.body.token)))
  assert.equal((await call({action:'verify',challenge:b.body.challenge,code:'246810'})).code,401)
  assert.equal((await call({action:'session',session:ok.body.token})).body.signedIn,true)
})
test('register, repeat login, service idempotency and inventory isolation',async()=>{
  const {db,call,login,notified}=setup(), s=await login('3055550142')
  const a=await call({action:'dashboard',session:s});assert.equal(a.body.registered,false)
  assert.equal((await call({action:'request',session:s,requestId:'12345678-1234-1234-1234-123456789abc',service:'Sharpening'})).code,403)
  assert.equal((await call({action:'register',session:s,firstName:'Alex',lastName:'Test'})).code,200)
  const req={action:'request',session:s,requestId:'12345678-1234-1234-1234-123456789abc',service:'Sharpening',knifeCount:10}
  assert.equal((await call(req)).body.saved,true);assert.equal((await call(req)).body.duplicate,true);assert.equal(notified(),1)
  const next=await login('3055550142')
  const d=await call({action:'dashboard',session:next});assert.equal(d.body.firstName,'Alex');assert.equal(d.body.requests.length,1)
  const rows=[...db.rows.entries()].filter(([k])=>k.startsWith('portalRequests/'));assert.equal(rows.length,1)
  const id=rows[0][0].split('/')[1];db.rows.get('leadAlerts/'+id).status='scheduled'
  assert.equal((await call({action:'dashboard',session:next})).body.requests[0].status,'Scheduled')
  assert.equal((await call({action:'knife',session:s,name:'Chef knife',maker:'Demo',requestId:req.requestId})).code,200)
  const knife=(await call({action:'dashboard',session:s})).body.knives[0]
  const other=await login('3055550143')
  await call({action:'register',session:other,firstName:'Other'})
  assert.deepEqual((await call({action:'dashboard',session:other})).body.knives,[])
  assert.equal((await call({action:'knife',session:other,id:knife.id,name:'Changed'})).code,404)
  assert.equal((await call({action:'dashboard',session:s})).body.knives[0].name,'Chef knife')
  await call({action:'logout',session:s});assert.equal((await call({action:'session',session:s})).code,401)
  assert.equal((await call({action:'session',session:next})).code,200)
})
test('legacy matching does not expose history until confirmed; only safe projections returned',async()=>{
  const {db,call,login}=setup()
  db.rows.set('customers/legacy',{phone:'(305) 555-0142',firstName:'Original',rewardsBalance:20,referralCode:'LEGACY42',notes:'Private'})
  db.rows.set('serviceRecords/service1',{customerId:'legacy',status:'paid',bladeCount:5,total:50,serviceDate:'2026-12-01',serviceNotes:'Internal only',customerPhone:'3055550142'})
  db.rows.set('rewardLedger/reward1',{customerId:'legacy',type:'referral_completed',amount:20,status:'issued',adminNotes:'Internal'})
  const s=await login('3055550142')
  await call({action:'register',session:s,firstName:'Alex'})
  let result=(await call({action:'dashboard',session:s})).body
  assert.equal(result.historyPending,true);assert.equal(result.rewardBalance,null);assert.deepEqual(result.services,[]);assert.equal(result.referralCode,null)
  const account=[...db.rows.entries()].find(([k])=>k.startsWith('portalAccounts/'))[1]
  assert.equal(account.customerId,'legacy');assert.equal(db.rows.get('customers/legacy').firstName,'Original')
  account.historyApproved=true
  result=(await call({action:'dashboard',session:s})).body
  assert.equal(result.rewardBalance,20);assert.equal(result.referralCode,'LEGACY42');assert.equal(result.services.length,1);assert.equal(result.rewards.length,1)
  assert(!JSON.stringify(result).includes('Internal'));assert(!JSON.stringify(result).includes('3055550142'))
  assert.equal(publicService({status:'draft',serviceNotes:'private'}),null)
  account.revokedAtMs=Date.now()+1;assert.equal((await call({action:'session',session:s})).code,401)
})
test('challenge rate limits, expired sessions, and server-only database rules',async()=>{
  const {db,call,login,sent}=setup(), s=await login('3055550142')
  const stored=db.rows.get('portalSessions/'+hash(s));assert(stored.expiresAtMs>Date.now());assert(stored.expiresAtMs<=Date.now()+SESSION_MS)
  stored.expiresAtMs=Date.now()-1;assert.equal((await call({action:'session',session:s})).code,401)
  for(let i=0;i<3;i++)assert.equal((await call({action:'begin',phone:'3055550142',ip:'test'})).code,200)
  assert.equal((await call({action:'begin',phone:'3055550142',ip:'test'})).code,429);assert.equal(sent(),4)
  const rules=readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')
  assert.match(rules,/match \/customers\/\{customerId\} \{\s*allow create: if isWriter\(\);\s*allow read: if isOperator\(\);/)
  assert.match(rules,/match \/portalSessions\/\{sessionId\} \{\s*allow read, write: if false;/)
})
