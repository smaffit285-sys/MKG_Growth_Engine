import { getAuth } from 'firebase-admin/auth'
import { database } from './website-intake.js'
import { loadPhotoChunk } from '../server/website-photos.mjs'

// Owner/admin account only. The query parameters are identifiers, not credentials.
export function createWebsitePhotoHandler({getDatabase=database, verifyToken=token=>getAuth().verifyIdToken(token)}={}) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    if(req.method!=='GET') return res.status(405).json({error:'Method not allowed'})
    const token=String(req.headers?.authorization||'').replace(/^Bearer\s+/i,'');
    if(!token) return res.status(401).json({error:'Sign in to view photos'})
    try {
      const db=await getDatabase()
      let identity
      try { identity=await verifyToken(token) } catch { return res.status(401).json({error:'Sign in again'}) }
      const staff=await db.collection('staffUsers').doc(identity.uid).get()
      if(!staff.exists || !['owner','admin'].includes(staff.data().role)) return res.status(403).json({error:'Owner or admin access required'})
      const {eventId,fileId,index} = req.query||{}
      if(typeof index!=='string' || !/^\d{1,2}$/.test(index)) return res.status(400).json({error:'Invalid chunk'})
      const photo=await loadPhotoChunk(db,eventId,fileId,Number(index))
      if(!photo) return res.status(404).json({error:'Photo not found'})
      res.setHeader('Content-Type','application/octet-stream')
      res.setHeader('Content-Length',String(photo.bytes.length))
      return res.status(200).send(photo.bytes)
    }catch(error){console.error('Private photo read failed',error?.message);return res.status(500).json({error:'Unable to read photo'})}
  }
}
export default createWebsitePhotoHandler()
