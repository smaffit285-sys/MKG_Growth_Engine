import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'

export default function WebsitePhoto({ eventId, photo,auto=false }) {
  const { currentUser, userRole } = useAuth()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(null)
  const objectUrl = useRef('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      active.current?.abort()
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    }
  }, [])
  const openButton=useRef(null)
  useEffect(()=>{
    if(!auto||!currentUser||!['owner','admin'].includes(userRole))return
    const timer=setTimeout(()=>openButton.current?.click(),0)
    return ()=>clearTimeout(timer)
  },[auto,currentUser,userRole,eventId,photo.id])
  if (!['owner', 'admin'].includes(userRole)) return <p className="text-zinc-500 text-xs">Photo available to owner/admin only.</p>
  async function openPhoto() {
    if (!currentUser || busy) return
    setBusy(true)
    setError('')
    const controller = new AbortController()
    active.current = controller
    try {
      const token = await currentUser.getIdToken()
      if (!Number.isInteger(photo.chunks) || photo.chunks < 1 || photo.chunks > 14) throw new Error('Invalid photo metadata.')
      const parts = []
      for (let i = 0; i < photo.chunks; i++) {
        const params = new URLSearchParams({ eventId, fileId: photo.id, index: String(i) })
        const response = await fetch('/api/website-photo?' + params, {
          headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) throw new Error('Photo could not be loaded. Try again.')
        parts.push(await response.arrayBuffer())
      }
      const file = new Blob(parts, { type: photo.type })
      if (file.size !== photo.size) throw new Error('The photo has an incomplete file.')
      if (!mounted.current) return
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
      objectUrl.current = URL.createObjectURL(file)
      setUrl(objectUrl.current)
    } catch (e) {
      if (mounted.current && e.name !== 'AbortError') setError(e.message)
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  const previewable = ['image/jpeg','image/png','image/webp','image/gif'].includes(photo.type)
  return <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 space-y-2">
    <p className="text-sm text-white break-all">{photo.name}</p>
    <p className="text-xs text-zinc-400">{(photo.size / 1024).toFixed(0)} KB · Original file</p>
    {!url && <button ref={openButton} type="button" disabled={busy} onClick={openPhoto} className="text-sm font-semibold text-orange-400 hover:underline">{busy ? 'Loading private photo…' : 'View photo'}</button>}
    {url && <>
      {previewable && <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={photo.name} className="w-full max-h-64 object-contain bg-zinc-950 rounded" /></a>}
      <a href={url} download={photo.name} className="text-sm font-semibold text-orange-400 hover:underline">Download original</a>
    </>}
    {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
  </div>
}
