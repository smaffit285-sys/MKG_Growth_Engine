import { useParams } from 'react-router-dom'
import { BRAND } from '../lib/brand'

export default function ReferralLanding() {
  const { referralCode } = useParams()
  const code = /^[A-Z0-9]{6,24}$/i.test(referralCode || '') ? referralCode : ''
  return <main className="public-shell"><section className="public-card space-y-5">
    <p className="page-eyebrow">{BRAND.businessName}</p>
    <h1 className="text-4xl font-bold text-white">A sharper introduction.</h1>
    <p className="text-gray-300">Register through your private account. MKG will confirm eligible referral benefits after service.</p>
    <a className="btn-primary" href={`${BRAND.websiteUrl}/account/${code ? '?ref='+encodeURIComponent(code) : ''}`}>Get started</a>
    <a className="btn-secondary" href={`${BRAND.websiteUrl}/r/${encodeURIComponent(code)}`}>Request service as a guest</a>
  </section></main>
}
