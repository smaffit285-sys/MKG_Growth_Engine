function configured(env, key, fallback) {
  const value = String(env?.[key] || '').trim()
  return value || fallback
}

function digits(value) {
  return String(value || '').replace(/\D/g, '')
}

export function createBrand(env = {}) {
  const websiteUrl = configured(env, 'VITE_BRAND_WEBSITE_URL', 'https://www.miamiknifeguy.com').replace(/\/+$/, '')
  const phoneE164 = configured(env, 'VITE_BRAND_PHONE_E164', '+13059095773')
  return Object.freeze({
    businessName: configured(env, 'VITE_BRAND_BUSINESS_NAME', 'Miami Knife Guy'),
    shorthand: configured(env, 'VITE_BRAND_SHORTHAND', 'MKG'),
    ownerName: configured(env, 'VITE_BRAND_OWNER_NAME', 'Sean'),
    phoneDisplay: configured(env, 'VITE_BRAND_PHONE_DISPLAY', '305-909-5773'),
    phoneSms: digits(phoneE164),
    phoneE164,
    website: configured(env, 'VITE_BRAND_WEBSITE', 'www.miamiknifeguy.com'),
    websiteUrl,
    email: configured(env, 'VITE_BRAND_EMAIL', 'miamiknifeguy@gmail.com'),
    tagline: configured(env, 'VITE_BRAND_TAGLINE', 'On the cutting edge since 2009'),
    socialHandle: configured(env, 'VITE_BRAND_SOCIAL_HANDLE', '@MiamiKnifeGuy'),
    reviewUrl: configured(env, 'VITE_BRAND_REVIEW_URL', websiteUrl.includes('miamiknifeguy.com') ? 'https://www.google.com/maps/place/Miami+Knife+Guy/@26.0911541,-80.2454439,9z/data=!3m1!4b1!4m6!3m5!1s0xa7ab485ee4b470eb:0x9e750736e273b955!8m2!3d26.091154!4d-80.2454439' : websiteUrl+'/review/'),
    reviewRequest: configured(env, 'VITE_BRAND_REVIEW_REQUEST', 'An honest review of your experience is always appreciated.'),
  })
}

export const BRAND = createBrand(import.meta.env)
export const MKG_BRAND = BRAND
