import { useEffect, useState } from 'react'
import { collection, doc, onSnapshot, query, runTransaction, serverTimestamp, updateDoc, where } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../contexts/AuthContext'
import { Link } from 'react-router-dom'

export default function CustomerPortalAdmin({customerId}){
  const {currentUser,userRole}=useAuth()
  const owner=['owner','admin'].includes(userRole)
  const [accounts,setAccounts]=useState([])
  const [knives,setKnives]=useState([])
  const [requestRows,setRequestRows]=useState([])
  const [notes,setNotes]=useState({})
  const [message,setMessage]=useState('')
  const [reviewed,setReviewed]=useState({})
  const [chosen,setChosen]=useState({})
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    if(!owner)return
    return onSnapshot(query(collection(db,'portalAccounts'),where('customerId','==',customerId)),snap=>setAccounts(snap.docs.map(d=>({id:d.id,...d.data()}))),()=>setMessage('Customer portal access records are unavailable.'))
  },[customerId,owner])
  const accountId=accounts[0]?.id
  useEffect(()=>{
    if(!owner||!accountId)return
    const stop1=onSnapshot(query(collection(db,'portalKnives'),where('accountId','==',accountId)),snap=>setKnives(snap.docs.map(d=>({id:d.id,...d.data()}))),()=>setMessage('Cutlery inventory is unavailable.'))
    const stop2=onSnapshot(query(collection(db,'portalRequests'),where('accountId','==',accountId)),snap=>setRequestRows(snap.docs.map(d=>({id:d.id,...d.data()}))),()=>setMessage('Portal requests are unavailable.'))
    return()=>{stop1();stop2()}
  },[owner,accountId])
  if(!owner)return null
  async function approve(account){
    if(!reviewed[account.id])return
    const target=chosen[account.id]||account.customerId
    if(account.candidateIds?.length>1&&!chosen[account.id])return
    setBusy(true);setMessage('')
    try{
      await runTransaction(db,async tx=>{
        const accessRef=doc(db,'portalAccounts',account.id),customerRef=doc(db,'customers',target)
        const [accessSnap,customerSnap]=await Promise.all([tx.get(accessRef),tx.get(customerRef)])
        const access=accessSnap.data()
        if(!access||!customerSnap.exists()||access.customerId!==account.customerId|| (target!==access.customerId&&!access.candidateIds?.includes(target)))throw Error('Account changed')
        const contact=customerSnap.data()
        const digits=String(contact.phone||contact.normalizedPhone||'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
        if(digits!==access.phone.slice(2))throw Error('Verified phone does not match selected customer')
        if(!contact.referralCode)tx.update(customerRef,{referralCode:access.referralCode})
        tx.update(accessRef,{customerId:target,historyApproved:true,reviewedAt:serverTimestamp(),reviewedBy:currentUser.uid})
      })
      setMessage('Customer history and rewards access approved.')
    }catch{setMessage('Approval failed. Check the verified mobile and selected customer record.')}
    finally{setBusy(false)}
  }
  async function toggleAccess(account){
    setBusy(true);setMessage('')
    try{await updateDoc(doc(db,'portalAccounts',account.id),{disabled:!account.disabled,revokedAtMs:Date.now(),reviewedAt:serverTimestamp(),reviewedBy:currentUser.uid});setMessage(account.disabled?'Private access restored. Customer must verify again.':'Access disabled and existing sessions revoked.')}
    catch{setMessage('Unable to change access.')}
    finally{setBusy(false)}
  }
  async function careNote(knife){
    setMessage('')
    try{await updateDoc(doc(db,'portalKnives',knife.id),{careNote:String(notes[knife.id]??knife.careNote??'').slice(0,500),updatedAt:serverTimestamp()});setMessage('Customer-visible care note saved.')}
    catch{setMessage('Unable to save care note.')}
  }
  async function setRequestStatus(id,status){
    setMessage('')
    try{await updateDoc(doc(db,'leadAlerts',id),{status,updatedAt:serverTimestamp()});setMessage('Service request status updated.')}
    catch{setMessage('Unable to update service request.')}
  }
  return <section className="bg-zinc-900 rounded-2xl border border-zinc-800 p-5 space-y-4">
    <h2 className="font-semibold text-lg text-white">Private customer access</h2>
    {message&&<p role="status" className="text-cyan-300 text-sm">{message}</p>}
    {!accounts.length?<p className="text-zinc-400 text-sm">No private account linked to this customer.</p>:accounts.map(a=><div key={a.id} className="border border-zinc-700 rounded-xl p-4 space-y-3">
      <p className="text-white font-medium">{a.firstName} {a.lastName} · {a.phone}</p>
      <p className="text-sm text-zinc-400">{a.disabled?'Disabled':a.historyApproved?'History access approved':'Historical record needs verification'} · {a.registered?'Registered':'Registration incomplete'}</p>
      {!a.historyApproved&&<>
        <p className="text-amber-200 text-xs">Before revealing historical service or rewards records, confirm this verified phone belongs to the original customer. Do not approve solely because a phone number matches.</p>
        {a.candidateIds?.length>1&&<><p className="text-zinc-400 text-xs">Multiple matching contacts. Review the records, choose the canonical customer, and reconcile earlier provisional activity manually if needed.</p><div className="space-y-2">{a.candidateIds.map(id=><label key={id} className="flex gap-2 text-sm text-white"><input type="radio" name={'candidate-'+a.id} checked={chosen[a.id]===id} onChange={()=>setChosen(p=>({...p,[a.id]:id}))}/><Link className="text-cyan-300 underline" to={'/customer/'+id}>Review customer {id.slice(-8)}</Link></label>)}</div></>}
        <label className="flex gap-2 text-sm text-white"><input type="checkbox" checked={!!reviewed[a.id]} onChange={e=>setReviewed(p=>({...p,[a.id]:e.target.checked}))}/>I confirmed the customer's identity and record ownership.</label>
        <button disabled={busy||!reviewed[a.id]||(a.candidateIds?.length>1&&!chosen[a.id])} onClick={()=>approve(a)} className="btn-primary disabled:opacity-40">Approve history access</button>
      </>}
      <button disabled={busy} onClick={()=>toggleAccess(a)} className="btn-secondary">{a.disabled?'Restore access':'Disable access & revoke sessions'}</button>
    </div>)}
    {accountId&&<>
      <h3 className="text-white font-medium">Portal requests</h3>
      {requestRows.length===0?<p className="text-zinc-400 text-sm">None yet.</p>:requestRows.map(row=><div className="bg-zinc-950 rounded-xl p-3 space-y-2" key={row.id}><p className="text-white">{row.service} {row.knifeCount?'· '+row.knifeCount+' knives':''}</p><p className="text-zinc-400 text-sm">{row.handoff} {row.notes}</p><div className="flex flex-wrap gap-2">{['contacted','scheduled','closed'].map(v=><button key={v} className="btn-secondary !text-xs" onClick={()=>setRequestStatus(row.id,v)}>Mark {v}</button>)}</div></div>)}
      <h3 className="text-white font-medium">Customer cutlery inventory</h3>
      {knives.filter(k=>!k.archived).length===0?<p className="text-sm text-zinc-400">No saved knives.</p>:knives.filter(k=>!k.archived).map(k=><div key={k.id} className="bg-zinc-950 rounded-xl p-4 space-y-2"><p className="text-white font-medium">{k.name} {k.maker&&'· '+k.maker}</p><p className="text-sm text-zinc-400">{k.notes}</p><label className="text-sm text-zinc-300">Customer-visible care recommendation<textarea className="field mt-2" maxLength={500} value={notes[k.id]??k.careNote??''} onChange={e=>setNotes(p=>({...p,[k.id]:e.target.value}))}/></label><button className="btn-secondary" onClick={()=>careNote(k)}>Save care note</button></div>)}
    </>}
  </section>
}
