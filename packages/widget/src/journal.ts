import type { ChainResult, WalletAuthorizationEvidence } from '../../../src/shared/types.js'
import type { Prepared, Selection, Status, Target } from './api.js'

export interface ChainProgress {
  chainId: number
  requestId?: string
  walletReference?: string
  sending?: number
  bundleId?: string
  offchainFailed?: boolean
  txHashes: string[]
}
export interface SavedAttempt {
  key: string
  id: string
  wallet: string
  prepared: Prepared
  partnerId?: string
  target?: Target
  notifySettlement?: boolean
  notifyFunds?: boolean
  received?: { attemptId: string; amount: string; symbol: string }
  sources?: Selection[]
  reportToken?: string
  reportTokenExpiresAt?: string
  authorization?: WalletAuthorizationEvidence
  contractProof?: unknown
  reportingClosed?: boolean
  chains: ChainProgress[]
  pending: { key: string; result: ChainResult }[]
  status?: Status
  notice?: string
}

export function matchesAttempt(record: SavedAttempt, status: Pick<Status, 'attemptId' | 'intentSessionId' | 'partnerId' | 'walletAddress' | 'recipient'>) {
  return status.attemptId === record.id && status.intentSessionId === record.prepared.intentSessionId &&
    (!record.partnerId || status.partnerId === record.partnerId) &&
    status.walletAddress?.toLowerCase() === record.wallet && status.recipient?.toLowerCase() === record.wallet
}

let connection: Promise<IDBDatabase> | undefined
function database() {
  if (!connection) connection = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('sweep-widget-execution-v1', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('attempts', { keyPath: 'key' })
    open.onsuccess = () => {
      open.result.onversionchange = () => { open.result.close(); connection = undefined }
      resolve(open.result)
    }
    open.onerror = () => { connection = undefined; reject(open.error) }
  })
  return connection
}

// Each read/modify/write is a single IndexedDB transaction. A second tab
// may help deliver evidence, but only the tab that created the attempt sends.
export async function journal(key: string, mutate?: (record: SavedAttempt | undefined) => SavedAttempt | undefined,
  archiveOnRelease: boolean | 'ifPending' = false): Promise<SavedAttempt | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('attempts', mutate ? 'readwrite' : 'readonly')
    const store = tx.objectStore('attempts')
    const request = store.get(key)
    let value: SavedAttempt | undefined
    let failure: unknown
    request.onsuccess = () => {
      value = request.result
      if (!mutate) return
      try {
        const previous = value
        value = mutate(value)
        if (value) store.put(value)
        else {
          if (previous && (archiveOnRelease === true || (archiveOnRelease === 'ifPending' &&
              previous.status?.status === 'settled' && (previous.notifyFunds || previous.notifySettlement)))) {
            const archived = { ...previous, key: key + '#' + previous.id, prepared: { ...previous.prepared, token: '' } }
            delete archived.authorization
            delete archived.contractProof
            delete archived.reportToken
            store.put(archived)
          }
          store.delete(key)
        }
      } catch (error) { failure = error; tx.abort() }
    }
    tx.oncomplete = () => resolve(value)
    tx.onabort = tx.onerror = () => reject(failure || tx.error || new Error('Cannot save wallet execution.'))
  })
}

export async function earlierAttempts(key: string): Promise<SavedAttempt[]> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const request = db.transaction('attempts').objectStore('attempts').getAll(IDBKeyRange.bound(key + '#', key + '#\uffff'))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function updateAttempt(key: string, id: string, change: (record: SavedAttempt) => void) {
  return journal(key, (record) => {
    if (!record || record.id !== id) throw new Error('This attempt was replaced.')
    change(record)
    return record
  })
}

export async function addEvidence(key: string, id: string, chainId: number, bundleId: string | undefined, hashes: string[]) {
  return updateAttempt(key, id, (record) => {
    const chain = record.chains.find((item) => item.chainId === chainId)!
    if (chain.bundleId && bundleId && chain.bundleId !== bundleId) throw new Error('Wallet returned conflicting batch identifiers.')
    const all = [...new Set([...chain.txHashes, ...hashes.map((hash) => hash.toLowerCase())])]
    if (all.length === chain.txHashes.length && (!bundleId || chain.bundleId === bundleId)) return
    if (bundleId) chain.bundleId = bundleId
    chain.txHashes = all
    delete chain.sending
    delete chain.walletReference
    record.pending.push({ key: crypto.randomUUID(), result: { chainId, ...(chain.bundleId ? { bundleId: chain.bundleId } : {}), txHashes: all } })
  })
}
