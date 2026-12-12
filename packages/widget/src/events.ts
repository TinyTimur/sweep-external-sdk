import { useEffect, useRef, useState } from 'react'
import { decimalToRawUnits } from '../../../src/browser/index.js'
import { WidgetApiError } from './api.js'
import type { Status, WidgetApi, WidgetProvider } from './api.js'
import { journal, matchesAttempt, updateAttempt } from './journal.js'
import type { SavedAttempt } from './journal.js'
import { currentAccount, finished } from './wallet.js'

/** One wallet, one target asset and the sum of all proven destination transfers. */
export interface SweepFundsReceived {
  status: 'confirmed'
  attemptId: string
  intentSessionId: string
  partnerId: string
  walletAddress: string
  recipient: string
  chainId: number
  tokenAddress: string
  symbol: string
  decimals: number
  /** Exact decimal token amount. */
  amount: string
  /** Integer string in token units. Use BigInt(amountRaw) for a separate transaction. */
  amountRaw: string
  transactions: Array<{ txHash: string; blockHash: string; amountRaw: string }>
}

export interface SweepEvents {
  onStatus?: (status: Status) => void
  /** Sweep completed. Outputs can still be estimated. */
  onSettled?: (status: Status) => void
  /**
   * Opt in before execution. Fires only after all receipts match the exact
   * output. Keep the widget mounted to observe it. Deduplicate by attemptId,
   * recheck the active account and request separate approval for any action.
   */
  onFundsReceived?: (funds: SweepFundsReceived) => void
}

function notify<T>(callback: ((payload: T) => void) | undefined, payload: T) {
  if (!callback) return
  // Isolate both mutable host code and rejected promises from wallet recovery.
  try { void Promise.resolve(callback(structuredClone(payload))).catch(() => {}) } catch { /* host-owned error */ }
}

const hash = /^0x[\da-f]{64}$/
const raw = /^[1-9]\d{0,77}$/
function matchesDelivery(record: SavedAttempt, status: Status, funds: SweepFundsReceived) {
  const { target } = record
  if (!target || !record.partnerId || !matchesAttempt(record, funds) || !matchesAttempt(record, status) ||
      status.status !== 'settled' || !status.settledOutputs.length || funds.chainId !== target.chainId ||
      funds.tokenAddress !== target.address || funds.symbol !== target.symbol || funds.decimals !== target.decimals ||
      typeof funds.amount !== 'string' || typeof funds.amountRaw !== 'string' || !raw.test(funds.amountRaw) ||
      !Array.isArray(funds.transactions) || !funds.transactions.length) return false
  const amounts = new Map<string, bigint>()
  for (const output of status.settledOutputs) {
    const txHash = output.txHash?.toLowerCase()
    if (!txHash || !hash.test(txHash) || output.chainId !== target.chainId || output.symbol !== target.symbol ||
        output.amountBasis !== 'actual' || typeof output.amount !== 'string') return false
    const amount = decimalToRawUnits(output.amount, target.decimals)
    if (amount <= 0n) return false
    amounts.set(txHash, (amounts.get(txHash) ?? 0n) + amount)
  }
  let total = 0n
  for (const tx of funds.transactions) {
    if (!hash.test(tx.txHash) || !hash.test(tx.blockHash) || typeof tx.amountRaw !== 'string' ||
        !raw.test(tx.amountRaw) || amounts.get(tx.txHash) !== BigInt(tx.amountRaw)) return false
    amounts.delete(tx.txHash)
    total += BigInt(tx.amountRaw)
  }
  return !amounts.size && total === BigInt(funds.amountRaw) && total === decimalToRawUnits(funds.amount, target.decimals)
}

// Both active and archived attempts use the same atomic claim. The claim is
// committed before invoking partner code, so a failed handler is not replayed.
async function claim(record: SavedAttempt, provider: WidgetProvider, active: () => boolean,
  status: Status, receipt?: SavedAttempt['received']) {
  if (!active()) return false
  if (await currentAccount(provider) !== record.wallet) throw new Error('Wallet changed.')
  const flag = receipt ? 'notifyFunds' : 'notifySettlement'
  let claimed = false
  await updateAttempt(record.key, record.id, latest => {
    if (!active() || !latest[flag] || !finished(latest) || latest.status?.status !== 'settled' ||
        !matchesAttempt(latest, status)) return
    delete latest[flag]
    latest.status = status
    if (receipt) latest.received = receipt
    claimed = true
  })
  return claimed && active()
}

export function useSweepEvents(record: SavedAttempt | undefined, api: WidgetApi, provider: WidgetProvider, events: SweepEvents) {
  const callbacks = useRef(events)
  callbacks.current = events
  const reported = useRef('')
  const [delivered, setDelivered] = useState<SavedAttempt['received']>()
  const [expiredId, setExpiredId] = useState<string>()
  const status = record?.status
  const id = record?.id
  const key = record?.key
  const complete = record && finished(record) && status?.status === 'settled' && !record.chains.some(c => c.offchainFailed)
  const settlement = Boolean(complete && record.notifySettlement && events.onSettled)
  const funds = Boolean(complete && record.notifyFunds && events.onFundsReceived)
  const confirmed = record?.received ?? (delivered?.attemptId === id ? delivered : undefined)
  const expired = Boolean(id && expiredId === id)

  useEffect(() => {
    if (!record || !status || !matchesAttempt(record, status)) return
    const version = record.id + '/' + status.status
    if (reported.current === version) return
    reported.current = version
    notify(callbacks.current.onStatus, status)
  }, [record, status])

  useEffect(() => {
    if (!id || !key || (!settlement && !funds)) return
    let current = true
    let timer: ReturnType<typeof setTimeout>
    let delay = 6000
    const active = () => current
    const poll = async () => {
      try {
        const saved = await journal(key)
        if (!current || !saved || saved.id !== id || saved.status?.status !== 'settled' ||
            !matchesAttempt(saved, saved.status) || !finished(saved)) return
        if (saved.received) setDelivered(saved.received)
        if (settlement && saved.notifySettlement && await claim(saved, provider, active, saved.status)) {
          notify(callbacks.current.onSettled, saved.status)
        }
        const token = saved.prepared.statusToken
        if (!current || !funds || !saved.notifyFunds || !token) return
        const result = await api.request<SweepFundsReceived | { status: 'pending' }>('funds', token)
        if (!current) return
        if (result.status !== 'confirmed') return retry()
        // Settlement may have initially exposed only estimates. Refresh them
        // before checking the transaction-by-transaction totals.
        const actual = saved.status.settledOutputs.some(out => out.amountBasis !== 'actual' || !out.txHash)
          ? await api.request<Status>('status', token) : saved.status
        if (!matchesDelivery(saved, actual, result)) return retry()
        const receipt = { attemptId: id, amount: result.amount, symbol: result.symbol }
        if (await claim(saved, provider, active, actual, receipt)) {
          setDelivered(receipt)
          notify(callbacks.current.onFundsReceived, result)
        } else if (current) {
          const latest = await journal(key)
          if (current && latest?.id === id && latest.received) setDelivered(latest.received)
        }
      } catch (error) {
        if (error instanceof WidgetApiError && error.status === 401) {
          if (current) setExpiredId(id)
          return
        }
        retry()
      }
    }
    function retry() {
      if (!current) return
      timer = setTimeout(() => void poll(), delay)
      delay = Math.min(delay * 2, 60_000)
    }
    void poll()
    return () => { current = false; clearTimeout(timer) }
  }, [api, provider, id, key, settlement, funds])

  return { confirming: funds && !confirmed && !expired, confirmed, expired }
}
