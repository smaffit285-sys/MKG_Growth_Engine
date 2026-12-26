import { BRAND } from '../lib/brand'

export default function CustomerCapture() {
  return <main className="public-shell"><section className="public-card space-y-5">
    <p className="page-eyebrow">{BRAND.businessName}</p>
    <h1 className="text-4xl font-bold text-white">Get your edge back.</h1>
    <p className="text-gray-300">Use your private account to register, request your first-knife-free offer and manage your service history.</p>
    <a className="btn-primary" href={`${BRAND.websiteUrl}/account/?offer=first_knife_free`}>Register or sign in</a>
    <a className="btn-secondary" href={`${BRAND.websiteUrl}/book/home/?guest=1`}>Request service without an account</a>
  </section></main>
}
