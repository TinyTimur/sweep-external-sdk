import type { ChainAction, WalletAuthorization } from '../shared/types.js'

export * from '../shared/index.js'

/** Minimal EIP-1193 provider surface the SDK needs. */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}

export interface ChainMetadata {
  name: string
  rpcUrls: string[]
  nativeCurrency: { name: string; symbol: string; decimals: number }
  explorerUrl?: string
}

/**
 * Read wallet_getCapabilities immediately before prepare and pass the result
 * unchanged in walletContext.walletCapabilities. {} means the wallet did not
 * report capabilities; Sweep then returns sequential sendTransaction actions.
 */
export async function readWalletCapabilities(
  provider: Eip1193Provider,
  address: string,
  chainIds?: number[]
): Promise<Record<string, unknown>> {
  try {
    const result = await provider.request({
      method: 'wallet_getCapabilities',
      params: chainIds?.length ? [address, chainIds.map(toHexQuantity)] : [address],
    })
    return result && typeof result === 'object' && !Array.isArray(result)
      ? result as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

/** Switch the wallet to chainId, adding the chain when the wallet does not know it. */
export async function ensureChain(
  provider: Eip1193Provider,
  chainId: number,
  chains: Record<number, ChainMetadata>
): Promise<void> {
  const meta = chains[chainId]
  const hex = `0x${Number(chainId).toString(16)}`
  const current = BigInt(String(await provider.request({ method: 'eth_chainId' })))
  if (current === BigInt(chainId)) return

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hex }],
    })
  } catch (error) {
    const code = (error as { code?: number } | null)?.code
    if (code !== 4902 || !meta?.rpcUrls?.length) throw error
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: hex,
          chainName: meta.name,
          nativeCurrency: meta.nativeCurrency,
          rpcUrls: meta.rpcUrls,
          blockExplorerUrls: meta.explorerUrl ? [meta.explorerUrl] : undefined,
        },
      ],
    })
    if (BigInt(String(await provider.request({ method: 'eth_chainId' }))) !== BigInt(chainId)) {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] })
    }
  }
  const after = BigInt(String(await provider.request({ method: 'eth_chainId' })))
  if (after !== BigInt(chainId)) {
    throw new Error(`Wallet is not on ${meta?.name || chainId}`)
  }
}

const authorizationFields = [
  ['partnerId', 'string'], ['intentSessionId', 'string'], ['attemptId', 'string'],
  ['wallet', 'address'], ['recipient', 'string'], ['executionCommitment', 'bytes32'],
  ['nonce', 'bytes32'], ['expiresAt', 'uint256'],
] as const

/** Verify the ordered calls against the commitment in the wallet challenge. */
export async function verifyPreparedCalls(prepared: {
  preparedDigest?: string; chainActions: ChainAction[]; walletAuthorization?: WalletAuthorization | null
}): Promise<void> {
  const { preparedDigest, chainActions, walletAuthorization } = prepared
  const invalid = () => new Error('The prepared calls do not match the Sweep authorization.')
  if (!preparedDigest || !/^[0-9a-f]{64}$/.test(preparedDigest) || !walletAuthorization || !chainActions.length) throw invalid()
  const plan = chainActions.map(action => {
    const batch = action.submitMethod === 'wallet_sendCalls'
    const calls = batch ? action.calls : action.transactions
    if ((!batch && action.submitMethod !== 'sendTransaction') || !Number.isSafeInteger(action.chainId) ||
        action.chainId < 1 || !calls?.length || calls.length !== action.transactionCount ||
        (batch ? action.transactions != null : action.calls != null) || action.atomicRequired !== batch) throw invalid()
    return [action.chainId, action.submitMethod, action.atomicRequired, calls.map(call => {
      if (!/^0x[0-9a-f]{40}$/i.test(call.to) || !/^0x(?:[\da-f]{2})*$/i.test(call.data || '0x')) throw invalid()
      const gas = 'gas' in call ? call.gas as string | null : null
      if (BigInt(call.value ?? 0) < 0n || (gas != null && BigInt(gas) <= 0n)) throw invalid()
      return [call.to.toLowerCase(), (call.data || '0x').toLowerCase(), BigInt(call.value ?? 0).toString(),
        batch || gas == null ? null : BigInt(gas).toString()]
    })]
  })
  const bytes = new TextEncoder().encode(JSON.stringify(['sweep-wallet-calls-v1', preparedDigest, plan]))
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
  if (walletAuthorization.message.executionCommitment !== '0x' + digest) throw invalid()
}

export async function signAuthorization(
  provider: Eip1193Provider,
  address: string,
  authorization: WalletAuthorization
): Promise<{ signature: string }> {
  const primaryType = 'SweepExecutionAuthorization'
  const { domain, types, message } = authorization
  const fields = authorizationFields.map(([name, type]) => ({ name, type }))
  const returned = types?.[primaryType]
  if (authorization.primaryType !== primaryType || !domain || Object.keys(domain).length !== 2 ||
      domain.name !== 'Sweep External Intent' || domain.version !== '1' || Object.keys(types ?? {}).length !== 1 ||
      !Array.isArray(returned) || returned.length !== fields.length ||
      fields.some((f, i) => returned[i]?.name !== f.name || returned[i]?.type !== f.type || Object.keys(returned[i]!).length !== 2) ||
      !message || Object.keys(message).length !== fields.length || fields.some(f => typeof message[f.name] !== 'string' || !message[f.name]) ||
      !/^0x[\da-f]{40}$/i.test(address) || message.wallet.toLowerCase() !== address.toLowerCase() ||
      !/^0x[\da-f]{64}$/i.test(message.executionCommitment) || !/^0x[\da-f]{64}$/i.test(message.nonce) ||
      !/^\d{1,20}$/.test(message.expiresAt) || BigInt(message.expiresAt) <= BigInt(Math.floor(Date.now() / 1000))) {
    throw new Error('Invalid or expired Sweep wallet authorization.')
  }
  const typedData = { domain: { name: domain.name, version: domain.version }, primaryType, message,
    types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }], [primaryType]: fields } }
  const signature = (await provider.request({
    method: 'eth_signTypedData_v4',
    params: [address, JSON.stringify(typedData)],
  })) as string
  return { signature }
}

export interface ChainActionEvidence {
  bundleId: string | null
  txHashes: string[]
}

export interface ExecuteChainActionOptions {
  /** Waits for a receipt and throws on revert; used between dependent sequential transactions. */
  waitForReceipt: (chainId: number, hash: string) => Promise<unknown>
  /** Optional: raise the gas LIMIT of prepared transactions, e.g. (g) => (g * 125n) / 100n. */
  addGasMargin?: (gas: bigint) => bigint
  /** Called as soon as a hash or bundle id exists; persist it before continuing. */
  onEvidence?: (evidence: ChainActionEvidence) => void | Promise<void>
  /** Persist this id before sending, so a lost wallet response can be recovered. */
  batchId?: string
  /** Runs immediately before each wallet submission, including dependent transactions. */
  beforeSend?: (index: number) => void | Promise<void>
}

const toHexQuantity = (v: string | number | bigint): string =>
  `0x${BigInt(v).toString(16)}`

/** Read additive EIP-5792 receipts without issuing another wallet submission. */
export async function readWalletBatchEvidence(provider: Eip1193Provider, chainId: number, bundleId: string) {
  const result = await provider.request({ method: 'wallet_getCallsStatus', params: [bundleId] }) as {
    id?: string; chainId?: string; status?: number; receipts?: { transactionHash?: string }[]
  } | null
  if (!result || result.id !== bundleId || typeof result.chainId !== 'string' ||
      BigInt(result.chainId) !== BigInt(chainId) || !Number.isInteger(result.status)) {
    throw new Error('Wallet batch status does not identify this batch and chain')
  }
  const receipts = result.receipts ?? []
  if (!Array.isArray(receipts) || receipts.some((r) => !/^0x[\da-f]{64}$/i.test(r?.transactionHash ?? ''))) {
    throw new Error('Wallet batch receipts contain an invalid transaction hash')
  }
  const status = result.status!
  if (status < 100 || (status >= 300 && status < 400) || status >= 700) throw new Error('Unrecognized wallet batch status')
  return { bundleId, status, txHashes: [...new Set(receipts.map((r) => r.transactionHash!.toLowerCase()))] }
}

/**
 * Execute one prepared chain action exactly as returned.
 * Returns the evidence to report to /submitted: a bundle id for
 * wallet_sendCalls, ordered hashes for sendTransaction.
 * Never alters to, data, value or call order.
 */
export async function executeChainAction(
  provider: Eip1193Provider,
  address: string,
  action: ChainAction,
  options: ExecuteChainActionOptions
): Promise<ChainActionEvidence> {
  const { waitForReceipt, addGasMargin = (g) => g, onEvidence } = options

  if (action.submitMethod === 'wallet_sendCalls') {
    const calls = (action.calls ?? []).map((c) => ({
      to: c.to,
      data: c.data || '0x',
      value: toHexQuantity(c.value || '0'),
    }))
    const requestedId = options.batchId ?? `partner-call-${globalThis.crypto.randomUUID()}`
    if (!requestedId || [...requestedId].length > 255) throw new Error('Invalid batch id')
    await options.beforeSend?.(0)
    // A wallet may have accepted the batch even when its response was lost.
    // A second send, including a legacy-version retry, can spend twice.
    const r = await provider.request({
      method: 'wallet_sendCalls',
      params: [{
        version: '2.0.0',
        id: requestedId,
        chainId: toHexQuantity(action.chainId),
        from: address,
        atomicRequired: Boolean(action.atomicRequired),
        calls,
      }],
    })
    const batchId = typeof r === 'string' ? r : (r as { id?: string } | null)?.id
    if (!batchId || typeof batchId !== 'string' || [...batchId].length > 255) {
      throw new Error('Wallet accepted the batch but returned no reportable id')
    }
    const evidence: ChainActionEvidence = { bundleId: batchId, txHashes: [] }
    await onEvidence?.(evidence) // report the bundle id NOW
    return evidence
  }

  if (action.submitMethod !== 'sendTransaction') {
    throw new Error(`Unsupported submitMethod "${String(action.submitMethod)}"`)
  }

  const txHashes: string[] = []
  const transactions = action.transactions ?? []
  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i]!
    const params: Record<string, string> = {
      from: address,
      chainId: toHexQuantity(action.chainId),
      to: tx.to,
      value: toHexQuantity(tx.value || '0'),
    }
    if (tx.data) params.data = tx.data
    if (tx.gas) params.gas = toHexQuantity(addGasMargin(BigInt(tx.gas)))

    await options.beforeSend?.(i)
    const hash = await provider.request({
      method: 'eth_sendTransaction',
      params: [params],
    })
    if (typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(hash)) {
      throw new Error('Wallet returned no usable transaction hash')
    }
    txHashes.push(hash)
    await onEvidence?.({ bundleId: null, txHashes: [...txHashes] })

    if (i < transactions.length - 1) {
      await waitForReceipt(action.chainId, hash) // later calls depend on it
    }
  }
  return { bundleId: null, txHashes }
}

export type RpcCall = (
  chainId: number,
  method: string,
  params: unknown[]
) => Promise<unknown>

/** Poll a read-only RPC for a transaction receipt; throws on revert or timeout. */
export async function waitForReceipt(
  rpc: RpcCall,
  chainId: number,
  hash: string,
  timeoutMs = 300_000
): Promise<unknown> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const receipt = (await rpc(chainId, 'eth_getTransactionReceipt', [hash])) as {
      status?: string
    } | null
    if (receipt) {
      if (receipt.status == null || BigInt(receipt.status) !== 1n) throw new Error(`Transaction did not succeed: ${hash}`)
      return receipt
    }
    await new Promise((r) => setTimeout(r, 3000))
  }
  throw new Error(`Timed out waiting for ${hash}`)
}
