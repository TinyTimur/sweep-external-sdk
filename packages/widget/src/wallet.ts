import { ensureChain, executeChainAction, readWalletBatchEvidence, signAuthorization, verifyPreparedCalls, waitForReceipt } from '../../../src/browser/index.js'
import type { ChainAction, ChainMetadata, WalletAuthorizationEvidence } from '../../../src/browser/index.js'
import type { Prepared, Selection, Status, Target, WidgetApi, WidgetProvider } from './api.js'
import { WidgetApiError } from './api.js'
import { addEvidence, journal, matchesAttempt, updateAttempt } from './journal.js'
import type { SavedAttempt } from './journal.js'

export const terminal = (status?: string) => ['settled', 'expired', 'failed'].includes(status ?? '')
export function finished(record: SavedAttempt) {
  if ((record.pending.length && !record.reportingClosed) || record.chains.some((c) => c.sending !== undefined ||
    (c.bundleId && !c.txHashes.length && !c.offchainFailed && record.status?.status === 'expired'))) return false
  if (record.chains.some((c) => c.offchainFailed) && record.chains.every((c) =>
    c.offchainFailed || (!c.txHashes.length && !c.bundleId && c.sending === undefined) ||
    terminal(record.status?.perChainStatus.find((p) => p.chainId === c.chainId)?.status))) return true
  return Boolean(record.status && terminal(record.status.status) && (record.status.status !== 'failed' ||
    record.status.perChainStatus.every((chain) => terminal(chain.status))))
}

// Only an untouched source or an approval-only prefix can be quoted again.
// The prepared quote-to-call mapping is more precise than a per-chain flag.
export function remainingSources(record: SavedAttempt) {
  if (!record.sources || record.chains.some((c) => c.sending !== undefined || c.walletReference)) return []
  return record.sources.filter((source) => {
    const progress = record.chains.find((c) => c.chainId === source.chainId)
    if (!progress) return false
    if (progress.offchainFailed || (!progress.bundleId && !progress.txHashes.length)) return true
    if (progress.bundleId) return false
    const action = record.prepared.chainActions.find((a) => a.chainId === source.chainId)
    if (!action?.transactions || !action.perLegPreview?.length || !action.quotePlans?.length) return false
    const matches = action.perLegPreview.filter((leg) => leg.sourceTokens.some((t) => t.address?.toLowerCase() === source.address))
    return matches.length > 0 && matches.every((leg) => {
      const plan = action.quotePlans.find((p) => p.quoteIndex === leg.legIndex)
      if (!plan || !Number.isInteger(plan.callStart) || plan.callCount < 1) return false
      if (progress.txHashes.length > (plan.primaryCallIndex ?? plan.callStart + plan.callCount - 1)) return false
      return action.transactions!.slice(plan.callStart, Math.min(plan.callStart + plan.callCount, progress.txHashes.length))
        .every((tx) => BigInt(tx.value || 0) === 0n && /^0x095ea7b3[\da-f]{128}$/i.test(tx.data) &&
          leg.sourceTokens.some((t) => t.address?.toLowerCase() === tx.to.toLowerCase()))
    })
  })
}
const addressOf = (accounts: unknown): string => Array.isArray(accounts) && /^0x[\da-f]{40}$/i.test(accounts[0]) ? String(accounts[0]).toLowerCase() : ''
export async function currentAccount(provider: WidgetProvider, connect = false) {
  return addressOf(await provider.request({ method: connect ? 'eth_requestAccounts' : 'eth_accounts' }))
}

async function assertWallet(provider: WidgetProvider, wallet: string, chainId?: number) {
  const accounts = await provider.request({ method: 'eth_accounts' })
  if (addressOf(accounts) !== wallet) throw new Error('The connected account changed. Reconnect the original wallet.')
  if (chainId && BigInt(String(await provider.request({ method: 'eth_chainId' }))) !== BigInt(chainId)) {
    throw new Error('Wallet network changed during the operation.')
  }
  // Some providers require the exact checksum casing they returned in eth_accounts.
  return (accounts as string[])[0]!
}
function assertFresh(prepared: Prepared) {
  if (prepared.status !== 'prepared' || !(Date.parse(prepared.expiresAt) > Date.now())) {
    throw new Error('The signing window expired. Review a new quote.')
  }
}

function metadata(prepared: Prepared): Record<number, ChainMetadata> {
  return Object.fromEntries(prepared.networks.filter((c) => c.network).map((c) => [c.chainId, c.network!]))
}

async function signAttempt(p: WidgetProvider, wallet: string, prepared: Prepared, active: () => void): Promise<WalletAuthorizationEvidence> {
  const auth = prepared.walletAuthorization
  if (!auth || auth.message.wallet.toLowerCase() !== wallet || auth.message.recipient.toLowerCase() !== wallet ||
      auth.message.attemptId !== prepared.attemptId || auth.message.intentSessionId !== prepared.intentSessionId) {
    throw new Error('Prepared authorization does not match this wallet or intent.')
  }
  await verifyPreparedCalls(prepared)
  const isContract = prepared.networks.some((c) => c.contract)
  const signatures: Record<string, string> = {}
  const chains = isContract ? prepared.networks : prepared.networks.slice(0, 1)
  for (const { chainId } of chains) {
    active()
    await assertWallet(p, wallet)
    await ensureChain(p, chainId, metadata(prepared))
    const signer = await assertWallet(p, wallet, chainId)
    active()
    assertFresh(prepared)
    signatures[chainId] = (await signAuthorization(p, signer, auth)).signature
  }
  const signature = Object.values(signatures)[0]
  if (!signature) throw new Error('The wallet returned no signature.')
  return isContract ? { scheme: 'erc1271', signature, signaturesByChain: signatures } : { signature }
}

async function requireGas(p: WidgetProvider, wallet: string, action: ChainAction, index: number, contract: boolean) {
  const calls = action.calls ?? action.transactions?.slice(index, index + 1) ?? []
  const value = calls.reduce((sum, call) => sum + BigInt(call.value || 0), 0n)
  const balance = BigInt(String(await p.request({ method: 'eth_getBalance', params: [wallet, 'pending'] })))
  let cost = 0n
  if (!contract) {
    const gasPrice = BigInt(String(await p.request({ method: 'eth_gasPrice' })))
    let units = calls.reduce((sum, call) => sum + BigInt(call.gas || 0), 0n)
    if (action.submitMethod === 'sendTransaction' && units === 0n && calls[0]) {
      const { to, data, value: v } = calls[0]
      units = BigInt(String(await p.request({ method: 'eth_estimateGas', params: [{ from: wallet, to, data, value: '0x' + BigInt(v || 0).toString(16) }] })))
    }
    cost = gasPrice * (units || 21_000n)
  }
  if (balance < value + cost) throw new Error('The source wallet needs more native currency for value and network gas.')
}

export async function deliverPending(api: WidgetApi, key: string, id: string) {
  const record = await journal(key)
  if (!record || record.id !== id || (!record.reportToken && !record.authorization)) return
  for (const item of record.pending) {
    await api.request('submitted', record.reportToken ?? record.prepared.token, {
      ...(record.reportToken ? {} : { walletAuthorization: record.authorization, contractProof: record.contractProof }),
      chainResults: [item.result] }, item.key)
    await updateAttempt(key, id, (latest) => { latest.pending = latest.pending.filter((event) => event.key !== item.key) })
  }
}

// A contract wallet can return a proposal hash and even echo it in the
// receipt. The mined block's transaction at the receipt position is the
// on-chain hash that Sweep's independent verifier needs.
async function resolveContractTransaction(p: WidgetProvider, chainId: number, reference: string) {
  if (BigInt(String(await p.request({ method: 'eth_chainId' }))) !== BigInt(chainId)) return
  const receipt = await p.request({ method: 'eth_getTransactionReceipt', params: [reference] }) as {
    blockNumber: string; blockHash: string; transactionIndex: string
  } | null
  if (!receipt || !receipt.blockHash || receipt.transactionIndex == null) return
  const block = await p.request({ method: 'eth_getBlockByNumber', params: [receipt.blockNumber, false] }) as {
    hash: string; transactions?: string[]
  } | null
  if (!block || block.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) return
  const hash = block.transactions?.[Number(BigInt(receipt.transactionIndex))]
  return typeof hash === 'string' && /^0x[\da-f]{64}$/i.test(hash) ? hash : undefined
}

export async function executePrepared(api: WidgetApi, p: WidgetProvider, key: string, wallet: string,
  response: Prepared, sources: Selection[],
  tracking: { target: Target; notifySettlement: boolean; notifyFunds: boolean },
  active: () => void, progress: (message: string) => void) {
  // Retain a private snapshot across asynchronous signature and wallet prompts.
  const prepared = structuredClone(response)
  assertFresh(prepared)
  const id = prepared.attemptId
  const partnerId = prepared.walletAuthorization?.message.partnerId
  if (!partnerId) throw new Error('Missing partner in Sweep authorization.')
  await journal(key, (existing) => {
    if (existing) throw new Error('An existing attempt is being tracked for this wallet.')
    // Recovery only needs the approval prefix and call positions. Never store
    // provider swap payloads, the signing grant or the typed challenge.
    const chainActions = prepared.chainActions.map(action => ({
      ...action, calls: null, transactions: action.transactions?.map(tx => ({
        ...tx, data: /^0x095ea7b3[\da-f]{128}$/i.test(tx.data) ? tx.data : '0x',
      })) ?? null,
    }))
    return { key, id, wallet, partnerId, ...tracking, prepared: { ...prepared, token: '', walletAuthorization: null, chainActions },
      sources, pending: [], chains: prepared.chainActions.map(({ chainId }) => ({ chainId, txHashes: [] })) }
  })
  try {
    progress('Sign the Sweep authorization in your wallet')
    const authorization = await signAttempt(p, wallet, prepared, active)
    const grant = await api.request<{ authorized: boolean; reportToken: string; reportTokenExpiresAt: string }>(
      'authorize', prepared.token, { walletAuthorization: authorization })
    if (!grant.authorized || !grant.reportToken || !prepared.statusToken) throw new Error('Sweep could not authorize reporting.')
    await updateAttempt(key, id, record => {
      record.reportToken = grant.reportToken
      record.reportTokenExpiresAt = grant.reportTokenExpiresAt
    })
    for (const action of prepared.chainActions) {
      const chainId = action.chainId
      active()
      const sender = await assertWallet(p, wallet)
      await ensureChain(p, chainId, metadata(prepared))
      const batchId = 'sweep-' + crypto.randomUUID()
      const isBatch = action.submitMethod === 'wallet_sendCalls'
      const contract = prepared.networks.find((n) => n.chainId === chainId)?.contract ?? false
      let submittedIndex: number | undefined
      try {
        await executeChainAction(p, sender, action, {
          batchId,
          beforeSend: async (index) => {
            active()
            await assertWallet(p, wallet, chainId)
            await requireGas(p, wallet, action, index, contract)
            await assertWallet(p, wallet, chainId)
            active()
            assertFresh(prepared)
            progress(isBatch ? 'Confirm the atomic batch in your wallet' : 'Confirm transaction ' + (index + 1) + ' of ' + action.transactionCount)
            await updateAttempt(key, id, (record) => {
              assertFresh(prepared)
              const chain = record.chains.find((item) => item.chainId === chainId)!
              chain.sending = index
              if (isBatch) chain.requestId = batchId
            })
            submittedIndex = index
          },
          onEvidence: async (evidence) => {
            submittedIndex = undefined
            if (contract && !isBatch) {
              const reference = evidence.txHashes.at(-1)!
              await updateAttempt(key, id, (record) => { record.chains.find((c) => c.chainId === chainId)!.walletReference = reference })
              const mined = await resolveContractTransaction(p, chainId, reference).catch(() => undefined)
              if (!mined) return
              await addEvidence(key, id, chainId, undefined, [mined])
            } else {
              await addEvidence(key, id, chainId, evidence.bundleId ?? undefined, evidence.txHashes)
            }
            // Evidence is durable. A transport outage must not lose it or interrupt a dependent call.
            try { await deliverPending(api, key, id) } catch (error) {
              if (error instanceof WidgetApiError && error.status < 500 && error.status !== 429 && error.code !== 'submit_in_progress') throw error
            }
          },
          waitForReceipt: async (_chain, hash) => {
            const receipt = await waitForReceipt(async (_, method, params) => {
              await assertWallet(p, wallet, chainId)
              return p.request({ method, params })
            }, chainId, hash)
            if (contract) {
              const mined = await resolveContractTransaction(p, chainId, hash)
              if (!mined) throw new Error('Waiting for the on-chain hash of the previous wallet transaction.')
              await addEvidence(key, id, chainId, undefined, [mined])
            }
            return receipt
          },
        })
      } catch (error) {
        const code = (error as { code?: number })?.code
        const declined = code === 4001 || code === 4100 || (isBatch && [-32601, -32602, 4200, 5700, 5710, 5740, 5750, 5760].includes(code ?? 0))
        if (submittedIndex !== undefined && declined) {
          await updateAttempt(key, id, (record) => {
            const chain = record.chains.find((item) => item.chainId === chainId)!
            delete chain.sending
            delete chain.requestId
          })
        }
        throw error
      }
    }
  } catch (error) {
    await journal(key, (record) => {
      if (record?.id !== id) return record
      if (!record.chains.some((c) => c.sending !== undefined || c.bundleId || c.txHashes.length)) return undefined
      record.notice = error instanceof Error ? error.message : 'Wallet execution was interrupted.'
      return record
    })
    throw error
  }
}

// Recovery may report an existing send. It never broadcasts a transaction.
export async function syncAttempt(api: WidgetApi, p: WidgetProvider, record: SavedAttempt) {
  const { key, id, prepared } = record
  for (const chain of record.chains) {
    if (chain.walletReference) {
      const mined = await resolveContractTransaction(p, chain.chainId, chain.walletReference).catch(() => undefined)
      if (mined) await addEvidence(key, id, chain.chainId, undefined, [mined])
    }
    const batch = chain.bundleId ?? chain.requestId
    if (!batch || chain.offchainFailed || (!record.reportToken && !record.authorization)) continue
    try {
      const { status, txHashes } = await readWalletBatchEvidence(p, chain.chainId, batch)
      if (status === 400 && !txHashes.length) {
        await updateAttempt(key, id, (latest) => {
          const item = latest.chains.find((c) => c.chainId === chain.chainId)!
          if (!item.txHashes.length) {
            item.offchainFailed = true
            delete item.sending
            latest.notice = 'Your wallet confirmed that this batch was not sent.'
          }
        })
      } else {
        await addEvidence(key, id, chain.chainId, batch, txHashes)
      }
    } catch { /* The wallet may be unavailable while Sweep tracks other chains. */ }
  }
  if (!record.reportingClosed) {
    try { await deliverPending(api, key, id) } catch (error) {
      if (!(error instanceof WidgetApiError) || (error.code !== 'execution_attempt_expired' &&
          !(error.code === 'widget_access_invalid' && Date.parse(record.reportTokenExpiresAt ?? '') <= Date.now()))) throw error
      await updateAttempt(key, id, (latest) => {
        latest.reportingClosed = true
        latest.notice = 'The Sweep reporting window closed. Check the transaction hashes in your wallet for their on-chain outcome.'
      })
    }
  }
  const status = await api.request<Status>('status', prepared.statusToken ?? prepared.token)
  return updateAttempt(key, id, latest => {
    if (!matchesAttempt(latest, status)) throw new Error('Sweep status does not match this wallet or attempt.')
    // An older poll in another tab cannot roll back a settled sweep.
    if (latest.status?.status !== 'settled') latest.status = status
    if (terminal(latest.status.status) && (!latest.pending.length || latest.reportingClosed)) {
      delete latest.reportToken
      delete latest.authorization
      delete latest.contractProof
    }
  })
}
