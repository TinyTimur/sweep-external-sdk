import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { decimalToRawUnits, readWalletBatchEvidence, readWalletCapabilities } from '../../../src/browser/index.js'
import type { WidgetQuoteAuthorization, WidgetQuoteContext } from '../../../src/shared/types.js'
import { signedQuote } from './quoteAuthorization.js'
import { WidgetApi } from './api.js'
import type { Asset, Prepared, Selection, Session, WidgetProvider, WidgetQuote } from './api.js'
import { useSweepEvents } from './events.js'
import type { SweepEvents } from './events.js'
import { addEvidence, earlierAttempts, journal } from './journal.js'
import type { SavedAttempt } from './journal.js'
import { currentAccount, executePrepared, finished, remainingSources, syncAttempt } from './wallet.js'
import './styles.css'

export interface SweepWidgetProps extends SweepEvents {
  /** Public ID issued for the partner, embedding origins and destination asset. */
  widgetId: string
  /** Required only for signed fees. Request a new approval from your server on every quote, even for zero. */
  getQuoteAuthorization?: (context: WidgetQuoteContext) => Promise<WidgetQuoteAuthorization>
  /** EIP-1193 provider from the host wallet. Omit to use window.ethereum. */
  provider?: WidgetProvider | null
  /** Origin of the configured Sweep runtime, including the port for local development. */
  apiUrl?: string
  /** Open the host's wallet selector when there is no provider yet. */
  onConnect?: () => void | Promise<void>
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const assetKey = (a: Pick<Asset, 'chainId' | 'address'>) => a.chainId + ':' + a.address.toLowerCase()
const short = (value: string) => value.slice(0, 6) + '…' + value.slice(-4)
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please retry.'
const nonce = () => crypto.randomUUID()

function quotedSources(quote: WidgetQuote): Selection[] {
  return quote.allocationPlan.legs.flatMap((leg) => leg.sourceAllocations.map((a) =>
    ({ chainId: a.chainId, address: a.address.toLowerCase(), amount: a.allocatedRawAmount })))
}

function Shell({ account, children }: { account?: string; children: ReactNode }) {
  return <section className="sw-widget" aria-label="Sweep wallet consolidation">
    <header className="sw-header">
      <span className="sw-brand"><i aria-hidden="true" />Sweep</span>
      {account && <span className="sw-address" title={account}><i aria-hidden="true" />{short(account)}</span>}
    </header>
    {children}
  </section>
}

export function SweepWidget(props: SweepWidgetProps) {
  const [injected, setInjected] = useState<WidgetProvider | null>(null)
  const [account, setAccount] = useState('')
  const [error, setError] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [historyVersion, setHistoryVersion] = useState(0)
  const provider = props.provider === undefined ? injected : props.provider
  const api = useMemo(() => new WidgetApi(props.widgetId, props.apiUrl), [props.widgetId, props.apiUrl])
  useEffect(() => {
    if (props.provider === undefined) setInjected((window as Window & { ethereum?: WidgetProvider }).ethereum ?? null)
  }, [props.provider])
  useEffect(() => {
    let active = true
    let revision = 0
    setAccount('')
    setError('')
    if (!provider) return
    function changed(accounts: unknown) {
      revision++
      if (active) setAccount(Array.isArray(accounts) && /^0x[\da-f]{40}$/i.test(accounts[0]) ? String(accounts[0]).toLowerCase() : '')
    }
    const disconnected = () => changed([])
    provider.on?.('accountsChanged', changed)
    provider.on?.('disconnect', disconnected)
    void currentAccount(provider).then((value) => { if (active && !revision) setAccount(value) })
      .catch((e) => { if (active) setError(message(e)) })
    return () => { active = false; provider.removeListener?.('accountsChanged', changed); provider.removeListener?.('disconnect', disconnected) }
  }, [provider])

  if (account && provider) return <div className="sw-embed" key={api.base + '/' + account}>
    <Connected api={api} wallet={account} provider={provider} events={props} archived={() => setHistoryVersion((v) => v + 1)} />
    <EarlierSweeps api={api} wallet={account} provider={provider} revision={historyVersion} events={props} />
  </div>
  async function connect() {
    setConnecting(true)
    setError('')
    try {
      if (provider) setAccount(await currentAccount(provider, true))
      else if (props.onConnect) await props.onConnect()
      else throw new Error('Open a wallet-enabled browser or connect a wallet in the host app.')
    } catch (e) { setError(message(e)) } finally { setConnecting(false) }
  }
  return <Shell><h2>Consolidate assets</h2><p className="sw-subtitle">Bring tokens from your networks into one asset in your wallet.</p>
    {error && <p role="alert" className="sw-error">{error}</p>}
    <button className="sw-primary" type="button" disabled={connecting} onClick={() => void connect()}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
  </Shell>
}

function EarlierSweeps({ api, wallet, provider, revision, events }: {
  api: WidgetApi; wallet: string; provider: WidgetProvider; revision: number; events: SweepEvents
}) {
  const [records, setRecords] = useState<SavedAttempt[]>([])
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const saved = await earlierAttempts(api.base + '/' + wallet)
        const next: SavedAttempt[] = []
        for (const record of saved) {
          if (!active) return
          const entry = finished(record) ? record : await syncAttempt(api, provider, record).catch(() => record)
          if (!entry || !active) continue
          next.push(entry)
        }
        if (active) setRecords(next)
      } finally { if (active) timer = setTimeout(() => void poll().catch(() => {}), 15_000) }
    }
    void poll().catch(() => {})
    return () => { active = false; clearTimeout(timer) }
  }, [api, wallet, provider, revision])
  if (!records.length) return null
  return <section className="sw-history" aria-label="Earlier sweeps"><strong>Earlier sweeps</strong>
    {records.map((record) => <EarlierSweep key={record.id} api={api} provider={provider} events={events} record={record}
      dismiss={() => setRecords((all) => all.filter((r) => r.id !== record.id))} />)}
  </section>
}

function EarlierSweep({ record, api, provider, events, dismiss }: {
  record: SavedAttempt; api: WidgetApi; provider: WidgetProvider; events: SweepEvents; dismiss: () => void
}) {
  const { confirming, confirmed, expired } = useSweepEvents(record, api, provider, events)
  return <div><code>{short(record.id)}</code>
    <span>{expired ? 'Tracking expired' : confirming ? 'Verifying receipt' : confirmed ? 'Funds received' : record.status?.status.replaceAll('_', ' ') ?? 'Tracking submission'}</span>
    {finished(record) && <button type="button" onClick={() => void journal(record.key, () => undefined)
      .then(dismiss).catch(() => {})}>{confirming ? 'Stop tracking' : 'Dismiss'}</button>}</div>
}

function Connected({ api, wallet, provider, events, archived }: {
  api: WidgetApi; wallet: string; provider: WidgetProvider; events: SweepWidgetProps; archived: () => void
}) {
  const key = api.base + '/' + wallet
  const [session, setSession] = useState<Session>()
  const [assets, setAssets] = useState<Asset[]>([])
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [quote, setQuote] = useState<WidgetQuote>()
  const [attempt, setAttempt] = useState<SavedAttempt>()
  const [busy, setBusy] = useState('Loading balances…')
  const [error, setError] = useState('')
  const [recoveryHash, setRecoveryHash] = useState('')
  const [clock, setClock] = useState(Date.now)
  const alive = useRef(false)
  const working = useRef(false)
  const { confirming, confirmed, expired } = useSweepEvents(attempt, api, provider, events)
  const assertActive = () => { if (!alive.current) throw new Error('Wallet or widget changed.') }

  const load = useCallback(async () => {
    const saved = await journal(key)
    if (!alive.current) return
    setAttempt(saved)
    if (saved) return
    const next = await api.request<Session>('sessions', undefined, { walletAddress: wallet })
    const data = await api.request<{ balances: Asset[] }>('balances', next.token)
    const spent = new Set<string>()
    for (const previous of await earlierAttempts(key)) {
      if (finished(previous)) continue
      const remaining = new Set(remainingSources(previous).map(assetKey))
      for (const source of previous.sources ?? []) if (!remaining.has(assetKey(source))) spent.add(assetKey(source))
    }
    if (alive.current) { setSession(next); setAssets(data.balances.filter((asset) => !spent.has(assetKey(asset)))) }
  }, [api, wallet, key])

  useEffect(() => {
    alive.current = true
    let current = true
    void load().catch((e) => { if (current) setError(message(e)) })
      .finally(() => { if (current) setBusy('') })
    return () => { current = false; alive.current = false }
  }, [load])

  const attemptId = attempt?.id
  const completed = attempt ? finished(attempt) : false
  useEffect(() => {
    if (!attemptId || completed) return
    let current = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const record = await journal(key)
        if (!record || record.id !== attemptId) { if (current) setAttempt(record); return }
        const next = await syncAttempt(api, provider, record)
        if (!current) return
        setAttempt(next)
        setClock(Date.now())
        setError('')
      } catch (e) { if (current) setError(message(e)) }
      if (current) timer = setTimeout(poll, 6000)
    }
    void poll()
    return () => { current = false; clearTimeout(timer) }
  }, [api, provider, key, attemptId, completed])
  useEffect(() => {
    if (!quote || attemptId) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [quote, attemptId])

  async function run(label: string, operation: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setError('')
    setBusy(label)
    try { await operation() } catch (e) { if (alive.current) setError(message(e)) }
    finally { working.current = false; if (alive.current) setBusy('') }
  }

  async function getQuote(sequential = false) {
    if (!session) return
    const sources = assets.filter((a) => selected[assetKey(a)] !== undefined).map((a) => {
      const input = selected[assetKey(a)]!
      const amount = input === 'max' ? 'max' : decimalToRawUnits(input, a.decimals).toString()
      if (amount === '0') throw new Error('Enter a positive amount of ' + a.symbol + '.')
      return { chainId: a.chainId, address: a.address, amount }
    })
    setQuote(await requestQuote(sources))
    setForceSequential(sequential)
  }

  async function requestQuote(sources: Selection[]) {
    let activeSession = session
    if (!activeSession || Date.parse(activeSession.tokenExpiresAt) <= Date.now() + 10_000) {
      activeSession = await api.request<Session>('sessions', undefined, { walletAddress: wallet })
      assertActive()
      setSession(activeSession)
    }
    let result: WidgetQuote
    if (activeSession.feeMode === 'signed') {
      if (!events.getQuoteAuthorization) throw new Error('This widget requires fee approval from the partner server.')
      result = await signedQuote(api, activeSession, sources, events.widgetId, wallet, events.getQuoteAuthorization, async () => {
        assertActive()
        if (await currentAccount(provider) !== wallet) throw new Error('Reconnect the wallet that requested this quote.')
        assertActive()
      })
    } else {
      if (events.getQuoteAuthorization) throw new Error('Signed fees are not enabled for this widget.')
      result = await api.request<WidgetQuote>('quote', activeSession.token, { sources }, nonce())
    }
    assertActive()
    if (result.quoteStatus !== 'ready' || !result.selectedPlan?.isFullPlan) throw new Error(result.failedSources[0]?.reason || 'No complete route for this selection. Try fewer assets.')
    const legs = result.selectedPlan.legs
    if (legs.length !== 1 || legs[0]!.target.chainId !== activeSession.target.chainId ||
        legs[0]!.target.address.toLowerCase() !== activeSession.target.address || legs[0]!.target.targetToken.decimals !== activeSession.target.decimals) {
      setQuote(undefined); setSession(undefined); setAssets([]); setSelected({})
      throw new Error('The receiving asset changed. Refresh balances and review the new destination.')
    }
    if (legs[0]!.summary.expectedOutputAmount == null) throw new Error('The route has no expected output amount. Request another quote.')
    setClock(Date.now())
    return result
  }

  async function quoteRemaining(previous: SavedAttempt) {
    const sources = remainingSources(previous)
    if (!sources.length) return
    const next = await requestQuote(sources)
    await journal(key, (current) => {
      if (!current || current.id !== previous.id || JSON.stringify(remainingSources(current)) !== JSON.stringify(sources)) {
        throw new Error('Wallet evidence changed. Review the remaining assets again.')
      }
      return undefined
    }, true)
    assertActive()
    archived()
    setSelected({}); setQuote(next); setAttempt(undefined); setBatchRefused(false)
  }

  const [forceSequential, setForceSequential] = useState(false)
  const [batchRefused, setBatchRefused] = useState(false)
  async function execute() {
    if (!quote || !session) return
    if (await currentAccount(provider) !== wallet) throw new Error('Reconnect the wallet that requested this quote.')
    const chainIds = [...new Set(quote.allocationPlan.legs.flatMap((leg) => leg.sourceAllocations.map((a) => a.chainId)))]
    const capabilities = forceSequential ? {} : await readWalletCapabilities(provider, wallet, chainIds)
    const prepared = await api.request<Prepared>('prepare', quote.token, { walletContext: { walletCapabilities: capabilities } }, nonce())
    assertActive()
    if (prepared.intentSessionId !== quote.intentSessionId) throw new Error('Prepared plan belongs to a different quote.')
    try {
      await executePrepared(api, provider, key, wallet, prepared, quotedSources(quote), {
        target: session.target, notifySettlement: Boolean(events.onSettled), notifyFunds: Boolean(events.onFundsReceived),
      }, assertActive, (label) => { if (alive.current) setBusy(label) })
    } catch (e) {
      const code = (e as { code?: number })?.code
      if (alive.current && prepared.chainActions.some((a) => a.submitMethod === 'wallet_sendCalls') &&
          [5700, 5740, 5750, 5760, -32601, 4200].includes(code ?? 0)) setBatchRefused(true)
      throw e
    } finally {
      const saved = await journal(key)
      if (alive.current) { setAttempt(saved); setQuote(undefined) }
    }
  }

  async function reset() {
    await journal(key, (existing) => {
      if (!existing) return
      const done = finished(existing)
      if ((existing.pending.length && !existing.reportingClosed) || (!done && existing.chains.some((c) => c.sending !== undefined || c.txHashes.length || c.bundleId))) {
        throw new Error('This wallet operation is still being tracked.')
      }
      return undefined
    }, !expired && 'ifPending')
    archived()
    setQuote(undefined); setAttempt(undefined); setSelected({}); setBatchRefused(false)
    await load()
  }
  const alert = error && <p role="alert" className="sw-error">{error}</p>
  const selectedCount = Object.keys(selected).length
  const remaining = quote ? Math.max(0, Math.ceil((Date.parse(quote.expiresAt) - clock) / 1000)) : 0
  const leg = quote?.selectedPlan?.legs[0]
  if (attempt) {
    const phase = attempt.chains.some((c) => c.offchainFailed) && completed ? 'failed' : attempt.status?.status ?? 'prepared'
    const ambiguous = attempt.chains.find((chain) => chain.sending !== undefined && !chain.offchainFailed)
    const clean = attempt.chains.every((chain) => !chain.bundleId && !chain.txHashes.length && chain.sending === undefined)
    return <Shell account={wallet}><h2>{phase === 'settled' ? 'Assets consolidated' : 'Track your sweep'}</h2>
      <p className="sw-subtitle" role="status">{({ prepared: 'Waiting for wallet evidence', wallet_submitted: 'Wallet submission received', provider_pending: 'Delivery in progress', settled: 'Delivery confirmed', failed: 'Execution failed', expired: 'Attempt expired' })[phase]}</p>
      <div className="sw-rows">{attempt.chains.map((c) => {
        const network = attempt.prepared.networks.find((n) => n.chainId === c.chainId)?.network
        const state = attempt.status?.perChainStatus.find((p) => p.chainId === c.chainId)?.status
        return <div key={c.chainId}><div className="sw-detail"><span>{network?.name ?? c.chainId}</span>
          <strong>{c.offchainFailed ? 'Not sent' : state?.replaceAll('_', ' ') ?? (c.bundleId ? 'Batch sent' : c.txHashes.length ? 'Submitted' : 'Waiting')}</strong></div>
          {c.txHashes.map((hash) => <div className="sw-detail" key={hash}><span>Transaction</span>
            {network?.explorerUrl?.startsWith('https://') ? <a href={network.explorerUrl.replace(/\/$/, '') + '/tx/' + hash} target="_blank" rel="noreferrer" title={hash}>{short(hash)}</a> : <code title={hash}>{short(hash)}</code>}</div>)}
        </div>
      })}</div>
      {expired && <p className="sw-subtitle">Receipt tracking expired. Check your destination wallet.</p>}
      {confirming && <p className="sw-subtitle">Verifying the exact amount on the destination network…</p>}
      {confirmed ? <p>Received · {confirmed.amount} {confirmed.symbol}</p> : attempt.status?.settledOutputs.map((out, index) => <p key={index}>{out.amountBasis === 'estimated' ? 'Estimated delivery' : 'Received'} · {out.amount} {out.symbol}</p>)}
      {attempt.notice && <p className="sw-subtitle">{attempt.notice}</p>}
      {ambiguous && <div className="sw-recover"><label>{ambiguous.requestId ? 'Batch ID from your wallet' : 'On-chain transaction hash from your wallet'} <input value={recoveryHash} onChange={(e) => setRecoveryHash(e.target.value.trim())} placeholder="0x…" /></label>
        <button type="button" disabled={!!busy || (ambiguous.requestId ? !recoveryHash || recoveryHash.length > 255 : !/^0x[\da-f]{64}$/i.test(recoveryHash))} onClick={() => void run('Reporting…', async () => {
          if (ambiguous.requestId) {
            const evidence = await readWalletBatchEvidence(provider, ambiguous.chainId, recoveryHash)
            await addEvidence(key, attempt.id, ambiguous.chainId, evidence.bundleId, evidence.txHashes)
          } else await addEvidence(key, attempt.id, ambiguous.chainId, undefined, [recoveryHash])
          setAttempt(await journal(key)); setRecoveryHash('')
        })}>Report transaction</button></div>}
      {(attempt.notice || Date.parse(attempt.prepared.expiresAt) <= clock) && remainingSources(attempt).length > 0 &&
        <button className="sw-primary" type="button" disabled={!!busy} onClick={() => void run('Quoting remaining assets…', () => quoteRemaining(attempt))}>Review remaining assets</button>}
      {alert}{(completed || clean) && <button className="sw-primary" type="button" disabled={!!busy} onClick={() => void run('Loading balances…', reset)}>Return to assets</button>}
    </Shell>
  }
  if (quote && leg && session) return <Shell account={wallet}><h2>Review sweep</h2>
    <p className="sw-subtitle">You receive on {session.target.chainName}</p>
    <div className="sw-amount">{leg.summary.expectedOutputAmount} <span>{leg.target.targetToken.symbol}</span></div>
    <div className="sw-rows">{quote.allocationPlan.legs.flatMap((l) => l.sourceAllocations.map((a) => <div className="sw-detail" key={assetKey(a)}>
      <span>Send {a.symbol}<small className="sw-network">{assets.find((asset) => asset.chainId === a.chainId)?.chainName ?? 'Chain ' + a.chainId}</small></span>
      <strong>{a.allocatedAmount}</strong></div>))}
      <div className="sw-detail"><span>Minimum received</span><strong>{leg.summary.minimumOutputAmount ?? 'Unavailable'} {session.target.symbol}</strong></div>
      {quote.feeBps != null && (quote.feeBps > 0 || session.feeMode === 'signed') &&
        <div className="sw-detail"><span>Partner fee</span><strong>{quote.feeBps / 100}%</strong></div>}
      {leg.summary.totalFeeUsd != null && <div className="sw-detail"><span>Estimated fees</span><strong>{usd.format(leg.summary.totalFeeUsd)}</strong></div>}
      {leg.summary.totalLossUsd != null && leg.summary.totalLossUsd > 0 && <div className="sw-detail"><span>Estimated total loss</span><strong>{usd.format(leg.summary.totalLossUsd)}</strong></div>}
      <div className="sw-detail"><span>Route</span><strong>{leg.provider}</strong></div>
      <div className="sw-detail"><span>Recipient</span><code className="sw-recipient">{wallet}</code></div></div>
    <p className="sw-subtitle">Your wallet will request an authorization signature and confirm the transactions on each source network.</p>
    {alert}<button type="button" className="sw-primary" disabled={!!busy} onClick={() => void run(remaining ? 'Preparing transactions…' : 'Refreshing quote…', remaining ? execute : async () => {
      setQuote(await requestQuote(quotedSources(quote)))
    })}>{busy || (remaining ? 'Confirm in wallet' : 'Refresh quote')}</button>
    <button type="button" className="sw-link" disabled={!!busy} onClick={() => void run('Loading balances…', async () => { setQuote(undefined); await load() })}>Back to assets</button>
  </Shell>
  const candidates = assets.filter((a) => !(a.address === session?.target.address && a.chainId === session.target.chainId))
  return <Shell account={wallet}><h2>Consolidate assets</h2>
    {session && <div className="sw-target"><span>Receive in your wallet</span><strong>{session.target.symbol} <small>on {session.target.chainName}</small></strong></div>}
    {candidates.length > 0 && <fieldset className="sw-assets"><legend>Choose assets</legend>{candidates.map((a) => {
      const k = assetKey(a), checked = Object.hasOwn(selected, k)
      return <div key={k} className={'sw-asset' + (checked ? ' sw-picked' : '')}><label>
        <input type="checkbox" checked={checked} disabled={!!busy} onChange={() => { setBatchRefused(false); setSelected((prev) => { const next = { ...prev }; if (checked) delete next[k]; else next[k] = 'max'; return next }) }} />
        <span className="sw-icon">{a.logoUrl ? <img src={a.logoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : a.symbol.slice(0, 2)}</span>
        <span className="sw-token"><strong>{a.symbol}</strong><small>{a.chainName}</small></span><span className="sw-value"><strong>{usd.format(a.usdValue)}</strong><small>{a.rawAmount == null ? '≈ ' : ''}{a.displayAmount}</small></span>
      </label>{checked && <div className="sw-input"><label>Amount <input aria-label={'Amount of ' + a.symbol + ' on ' + a.chainName} inputMode="decimal" disabled={!!busy} placeholder="Max available" value={selected[k] === 'max' ? '' : selected[k]} onChange={(e) => setSelected({ ...selected, [k]: e.target.value })} /></label>
        <button type="button" disabled={!!busy} onClick={() => setSelected({ ...selected, [k]: 'max' })}>Max</button></div>}</div>
    })}</fieldset>}
    {!busy && session && !candidates.length && <p className="sw-subtitle">No other supported assets were found in this wallet.</p>}
    {alert}
    {batchRefused && <button type="button" className="sw-link" disabled={!!busy} onClick={() => void run('Quoting…', () => getQuote(true))}>Get a new quote for separate transactions</button>}
    {selectedCount ? <button type="button" className="sw-primary" disabled={!!busy} onClick={() => void run('Finding a route…', () => getQuote())}>{busy || 'Review sweep'}</button> :
      <button type="button" className="sw-primary" disabled={!!busy || candidates.length > 0} onClick={() => void run('Loading balances…', load)}>{busy || (candidates.length ? 'Select assets to continue' : 'Refresh balances')}</button>}
  </Shell>
}
