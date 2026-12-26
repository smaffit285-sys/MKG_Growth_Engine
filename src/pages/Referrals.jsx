import { useState, useEffect } from 'react'
import { db } from '../lib/firebase'
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  limit,
  doc,
  updateDoc,
  serverTimestamp,
  getDoc,
  runTransaction,
} from 'firebase/firestore'

const STATUS_COLORS = {
  pending: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
  activated: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
  completed: 'bg-green-500/20 text-green-400 border-green-500/30',
  flagged: 'bg-red-500/20 text-red-400 border-red-500/30',
}

export default function Referrals() {
  const [referrals, setReferrals] = useState([])
  const [customers, setCustomers] = useState({})
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [processing, setProcessing] = useState({})
  const [amounts, setAmounts] = useState({})
  const [error, setError] = useState('')

  useEffect(() => {
    // TODO: implement pagination for scale
    const q = query(collection(db, 'referrals'), orderBy('createdAt', 'desc'), limit(50))
    const unsub = onSnapshot(q, async (snap) => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      setReferrals(docs)
      setLoading(false)
      const ids = new Set()
      docs.forEach(r => {
        ids.add(r.referringCustomerId)
        ids.add(r.referredCustomerId)
      })
      const custMap = {}
      await Promise.all(Array.from(ids).map(async id => {
        if (id) {
          const d = await getDoc(doc(db, 'customers', id))
          if (d.exists()) custMap[id] = d.data()
        }
      }))
      setCustomers({ ...custMap })
    })
    return unsub
  }, [])

  const getName = (id) => {
    const c = customers[id]
    return c ? c.firstName + ' ' + c.lastName : id || 'Unknown'
  }

  // Staff confirms qualifying completion and the actual credit. A single
  // transaction updates the referral, balance and deterministic ledger entry.
  const handleComplete = async (referral) => {
    if (processing[referral.id]) return
    const value = amounts[referral.id]
    const amount = Number(value)
    if (value === undefined || value === '' || !Number.isFinite(amount) || amount < 0 || amount > 500 || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) {
      setError('Enter the approved credit amount (0 if none).')
      return
    }
    setError('')
    setProcessing(p => ({ ...p, [referral.id]: true }))
    try {
      await runTransaction(db, async tx => {
        const referralRef = doc(db, 'referrals', referral.id)
        const row = (await tx.get(referralRef)).data()
        if (!row || row.status === 'completed') return
        if (row.fraudFlag || !['pending','activated'].includes(row.status) || row.referringCustomerId === row.referredCustomerId) throw Error('Referral is not eligible.')
        const customerRef = doc(db, 'customers', row.referringCustomerId)
        const ledgerRef = doc(db, 'rewardLedger', 'referral-credit-' + referral.id)
        const [customerSnap, ledgerSnap] = await Promise.all([tx.get(customerRef),tx.get(ledgerRef)])
        if (!customerSnap.exists() || ledgerSnap.exists() || row.referralRewardIssued) throw Error('Review the existing reward before completing.')
        const customer = customerSnap.data()
        tx.update(referralRef,{status:'completed',completedServiceDate:serverTimestamp(),referralRewardIssued:amount>0,rewardAmount:amount})
        tx.update(customerRef,{rewardsBalance:Math.round((Number(customer.rewardsBalance||0)+amount)*100)/100,completedReferrals:Number(customer.completedReferrals||0)+1,lastActivity:serverTimestamp()})
        if(amount>0)tx.set(ledgerRef,{customerId:row.referringCustomerId,type:'referral_completed',amount,status:'issued',source:'referral',relatedReferralId:referral.id,createdAt:serverTimestamp()})
      })
    } catch {
      setError('Referral was not completed. Confirm eligibility and existing credits before retrying.')
    } finally {
      setProcessing(p => ({ ...p, [referral.id]: false }))
    }
  }

  const handleFlagFraud = async (referral) => {
    if (processing[referral.id]) return
    setProcessing(p => ({ ...p, [referral.id]: true }))
    try {
      await updateDoc(doc(db, 'referrals', referral.id), {
        fraudFlag: true,
        status: 'flagged',
      })
    } catch (e) {
      console.error(e)
    } finally {
      setProcessing(p => ({ ...p, [referral.id]: false }))
    }
  }

  const filtered = filter === 'all' ? referrals : referrals.filter(r => r.status === filter)

  const tabs = ['all', 'pending', 'completed', 'flagged']

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-neon-cyan mb-6">Referrals</h1>
      {error&&<p role="alert" className="text-red-300 mb-3">{error}</p>}
      <div className="flex gap-2 mb-6">
        {tabs.map(t => (
          <button
            key={t}
            onClick={() => setFilter(t)}
            className={`px-4 py-2 rounded-lg text-sm font-medium capitalize transition-colors ${
              filter === t
                ? 'bg-neon-pink text-white'
                : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      {loading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-16 bg-gray-800 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center text-gray-500 py-12">No referrals found</div>
      ) : (
        <div className="bg-zinc-900 rounded-2xl border border-zinc-800 overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-zinc-800">
                <th className="text-left text-gray-400 text-sm font-medium px-4 py-3">Referring Customer</th>
                <th className="text-left text-gray-400 text-sm font-medium px-4 py-3">Referred Customer</th>
                <th className="text-left text-gray-400 text-sm font-medium px-4 py-3">Status</th>
                <th className="text-left text-gray-400 text-sm font-medium px-4 py-3">Date</th>
                <th className="text-left text-gray-400 text-sm font-medium px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((referral) => (
                <tr key={referral.id} className="border-b border-zinc-800/50 hover:bg-zinc-800/30">
                  <td className="px-4 py-3 text-white text-sm">{getName(referral.referringCustomerId)}</td>
                  <td className="px-4 py-3 text-white text-sm">{getName(referral.referredCustomerId)}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-full text-xs border ${STATUS_COLORS[referral.status] || STATUS_COLORS.pending}`}>
                      {referral.status || 'pending'}
                    </span>
                    {referral.fraudFlag && (
                      <span className="ml-2 px-2 py-1 rounded-full text-xs bg-red-500/20 text-red-400 border border-red-500/30">Fraud</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-sm">
                    {referral.createdAt?.toDate ? referral.createdAt.toDate().toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      {['pending','activated'].includes(referral.status) && (
                        <>
                        <input aria-label="Confirmed reward amount" type="number" min="0" max="500" step="0.01" placeholder="Credit $" value={amounts[referral.id]??''} onChange={e=>setAmounts(p=>({...p,[referral.id]:e.target.value}))} className="field !w-24"/>
                        <button
                          onClick={() => handleComplete(referral)}
                          disabled={processing[referral.id]}
                          className="px-3 py-1 bg-green-600 hover:bg-green-700 disabled:bg-green-900 text-white text-xs rounded-lg transition-colors"
                        >
                          {processing[referral.id] ? '...' : 'Confirm completed & award'}
                        </button>
                        </>
                      )}
                      {!referral.fraudFlag && referral.status !== 'flagged' && (
                        <button
                          onClick={() => handleFlagFraud(referral)}
                          disabled={processing[referral.id]}
                          className="px-3 py-1 bg-red-700 hover:bg-red-800 disabled:bg-red-900 text-white text-xs rounded-lg transition-colors"
                        >
                          Flag Fraud
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
