import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { FieldValue } from 'firebase-admin/firestore'

// Firestore's document limit is 1 MiB. Each private document stores at most
// 384 KiB of the original bytes. No public bucket, base64 in activity, or indexable URL.
export const CHUNK_BYTES = 384 * 1024
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const MAX_PHOTOS = 4
export const validEventId = value => typeof value === 'string' && /^[a-zA-Z0-9._:-]{8,160}$/.test(value)
const validSession = validEventId
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const photoKey = (eventId, slot) => hash(`${eventId}:${slot}`)
const chunkKey = (id, index) => `${id}-${index}`
const allowedTypes = new Set(['image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif'])
function safeName(value) {
  // eslint-disable-next-line no-control-regex
  return String(value || 'knife-photo').replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180) || 'knife-photo'
}
function imageSignature(bytes, type) {
  if (type === 'image/jpeg') return bytes.subarray(0,3).equals(Buffer.from([255,216,255]))
  if (type === 'image/png') return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  if (type === 'image/webp') return bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'
  if (type === 'image/gif') return ['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6))
  return bytes.toString('ascii',4,8)==='ftyp' && /heic|heix|hevc|hevx|heim|heis|mif1|msf1/.test(bytes.toString('ascii',8,40))
}
export function validatePhotoChunk(input) {
  const {eventId,sessionId,slot,index,totalBytes,mediaType,data} = input || {}
  if (!validEventId(eventId) || !validSession(sessionId)) throw new Error('Invalid photo event or session')
  if (!Number.isInteger(slot) || slot<0 || slot>=MAX_PHOTOS) throw new Error('Invalid photo slot')
  if (!Number.isInteger(totalBytes) || totalBytes<1 || totalBytes>MAX_PHOTO_BYTES || !allowedTypes.has(mediaType)) throw new Error('Unsupported photo type or size')
  const count=Math.ceil(totalBytes/CHUNK_BYTES)
  if (!Number.isInteger(index) || index<0 || index>=count) throw new Error('Invalid photo chunk')
  const expectedSize=Math.min(CHUNK_BYTES,totalBytes-index*CHUNK_BYTES)
  if(typeof data!=='string' || data.length>Math.ceil(CHUNK_BYTES/3)*4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Invalid encoded photo chunk')
  const bytes=Buffer.from(data,'base64')
  if(bytes.length!==expectedSize || bytes.toString('base64')!==data) throw new Error('Invalid photo chunk length')
  if(index===0 && !imageSignature(bytes,mediaType)) throw new Error('File is not the declared image type')
  return { eventId, sessionId, slot, index, totalBytes, mediaType, name:safeName(input.name), count, bytes, digest:hash(bytes) }
}

export async function storePhotoChunk(db, input) {
  const part=validatePhotoChunk(input)
  const id=photoKey(part.eventId,part.slot)
  const manifestRef=db.collection('websitePhotoFiles').doc(id)
  const pieceRef=db.collection('websitePhotoChunks').doc(chunkKey(id,part.index))
  return db.runTransaction(async tx=>{
    const snap=await tx.get(manifestRef)
    const piece=await tx.get(pieceRef)
    const old=snap.exists?snap.data():null
    const metadata={eventId:part.eventId,sessionId:part.sessionId,slot:part.slot,name:part.name,mediaType:part.mediaType,totalBytes:part.totalBytes,count:part.count}
    if(old && Object.entries(metadata).some(([key,value])=>old[key]!==value)) throw new Error('Photo metadata conflict')
    if(!old && part.index!==0) throw new Error('Upload the first photo chunk first')
    if(piece.exists && piece.data().digest!==part.digest) throw new Error('Photo chunk conflict')
    const received=[...new Set([...(old?.received || []),part.index])].sort((a,b)=>a-b)
    if(!piece.exists) tx.create(pieceRef,{fileId:id,index:part.index,digest:part.digest,bytes:part.bytes,createdAt:FieldValue.serverTimestamp()})
    if(!piece.exists || !old) tx.set(manifestRef,{...metadata,received,complete:received.length===part.count,updatedAt:FieldValue.serverTimestamp(),...(!old?{createdAt:FieldValue.serverTimestamp()}: {})},{merge:true})
    return {saved:true,photoId:id,complete:received.length===part.count}
  })
}

// Only accept a manifest matching this exact authenticated website event/session.
export async function resolveEventPhotos(db,eventId,sessionId,slots) {
  if(slots==null || (Array.isArray(slots) && slots.length===0)) return []
  if(!validEventId(eventId) || !validSession(sessionId) || !Array.isArray(slots) || slots.length>MAX_PHOTOS || new Set(slots).size!==slots.length || slots.some(slot=>!Number.isInteger(slot)||slot<0||slot>=MAX_PHOTOS)) throw new Error('Invalid photo attachment slots')
  const result=[]
  for(const slot of slots){
    const id=photoKey(eventId,slot)
    const snap=await db.collection('websitePhotoFiles').doc(id).get()
    const file=snap.exists?snap.data():null
    if(!file || file.eventId!==eventId || file.sessionId!==sessionId || !file.complete || file.received?.length!==file.count) throw new Error('Photo is missing or incomplete')
    result.push({id,name:file.name,type:file.mediaType,size:file.totalBytes,chunks:file.count})
  }
  return result
}

export async function loadPhotoChunk(db,eventId,fileId,index) {
  if(!validEventId(eventId) || typeof fileId!=='string'||!/^[a-f0-9]{64}$/.test(fileId)||!Number.isInteger(index)||index<0) return null
  const event=await db.collection('customerEvents').doc(eventId).get()
  if(!event.exists || !(event.data().attachments||[]).some(item=>item.id===fileId)) return null
  const snap=await db.collection('websitePhotoFiles').doc(fileId).get()
  const file=snap.exists?snap.data():null
  if(!file || file.eventId!==eventId || !file.complete || index>=file.count) return null
  const chunk=await db.collection('websitePhotoChunks').doc(chunkKey(fileId,index)).get()
  if(!chunk.exists) return null
  const bytes=chunk.data().bytes
  const buffer=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes)
  if(buffer.length!==Math.min(CHUNK_BYTES,file.totalBytes-index*CHUNK_BYTES) || hash(buffer)!==chunk.data().digest) throw new Error('Photo integrity check failed')
  return {bytes:buffer,mediaType:file.mediaType}
}
