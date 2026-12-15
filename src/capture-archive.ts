import { DISCREPANCY_MAX_BYTES } from './discrepancy-bundle'

const databaseName = 'aznetsim-capture-evidence'
const storeName = 'captures'
const maxTotalBytes = 64_000_000
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function captureArchive(id: string, operation: 'read' | 'write' | 'remove', bytes?: Uint8Array): Promise<Uint8Array | undefined> {
  if (!idPattern.test(id) || operation === 'write' && (!bytes || bytes.byteLength > DISCREPANCY_MAX_BYTES)) {
    throw new Error('Invalid capture evidence archive.')
  }
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    let abandoned = false
    request.onupgradeneeded = () => { request.result.createObjectStore(storeName) }
    request.onsuccess = () => {
      if (abandoned) { request.result.close(); return }
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => { abandoned = true; reject(new Error('Capture evidence storage is blocked.')) }
  })
  try {
    return await new Promise<Uint8Array | undefined>((resolve, reject) => {
      const transaction = db.transaction(storeName, operation === 'read' ? 'readonly' : 'readwrite')
      const store = transaction.objectStore(storeName)
      let result: Uint8Array | undefined
      let failure: Error | undefined
      if (operation === 'read') {
        const request = store.get(id)
        request.onsuccess = () => {
          if (request.result === undefined) return
          if (!(request.result instanceof Uint8Array) || request.result.byteLength > DISCREPANCY_MAX_BYTES) {
            failure = new Error('Saved capture evidence is invalid or oversized.')
            transaction.abort()
          } else result = request.result
        }
      } else if (operation === 'remove') store.delete(id)
      else {
        let total = bytes!.byteLength, count = 1
        const cursor = store.openCursor()
        cursor.onsuccess = () => {
          const entry = cursor.result
          if (!entry) { store.put(bytes, id); return }
          if (entry.key !== id) {
            if (!(entry.value instanceof Uint8Array)) {
              failure = new Error('Saved capture evidence storage is invalid.')
              transaction.abort()
              return
            }
            total += entry.value.byteLength
            count++
          }
          if (total > maxTotalBytes || count > 64) {
            failure = new Error('Local capture evidence storage exceeds 64 MB or 64 documents. Export issue ZIPs and remove unused captured designs before retrying.')
            transaction.abort()
          } else entry.continue()
        }
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Capture evidence storage failed.'))
    })
  } finally { db.close() }
}
