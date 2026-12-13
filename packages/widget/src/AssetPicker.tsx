import { useMemo, useRef, useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { Asset, Target } from './api.js'
import { Header } from './Frame.js'
import { assetKey, Icon, NetworkIcon, TokenIcon, tokenName, usd } from './visuals.js'

type Choices = Record<string, string>
type Props = {
  wallet: string
  assets: Asset[]
  target: Target | undefined
  selected: Choices
  setSelected: Dispatch<SetStateAction<Choices>>
  busy: string
  error: ReactNode
  fallback: ReactNode
  review: () => void
  refresh: () => void
}

const limit = 50
const countLabel = (n: number) => n + (n === 1 ? ' asset' : ' assets')
function groupByChain(assets: Asset[]) {
  const groups = new Map<number, Asset[]>()
  for (const asset of assets) {
    const group = groups.get(asset.chainId)
    if (group) group.push(asset)
    else groups.set(asset.chainId, [asset])
  }
  return Array.from(groups, ([id, tokens]) => ({ id, name: tokens[0]!.chainName, tokens }))
}

function TokenRow({ asset, input, disabled, toggle, setInput }: {
  asset: Asset; input: string | undefined; disabled: boolean; toggle: () => void; setInput: (value: string) => void
}) {
  const checked = input !== undefined
  const balance = (asset.rawAmount == null ? '≈ ' : '') + asset.displayAmount
  const amountLabel = 'Amount of ' + asset.symbol + ' on ' + asset.chainName
  return <div className={'sw-asset' + (checked ? ' sw-picked' : '')}>
    <label className="sw-asset-label" title={asset.address}>
      <TokenIcon asset={asset} />
      <span className="sw-token"><strong dir="auto">{asset.symbol}</strong><small>{tokenName(asset)}</small></span>
      <span className="sw-value">
        <strong data-long={balance.length > 15 || undefined}>{balance}</strong><small>{usd.format(asset.usdValue)}</small>
      </span>
      <span className="sw-checkbox">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={toggle}
          aria-label={asset.symbol + ' on ' + asset.chainName + ', ' + balance + ', ' + asset.address} />
        {checked && <Icon name="check" size={16} />}
      </span>
    </label>
    {checked && <div className="sw-edit">
      <span>Amount</span>
      <input type="text" inputMode="decimal" aria-label={amountLabel} autoComplete="off" disabled={disabled}
        placeholder={input === 'max' ? 'Max available' : '0.00'} title={balance} value={input === 'max' ? '' : input} onChange={(e) => setInput(e.target.value)} />
      <button type="button" aria-label={'Use max ' + asset.symbol + ' on ' + asset.chainName}
        aria-pressed={input === 'max'} disabled={disabled} onClick={() => setInput('max')}>Max</button>
    </div>}
  </div>
}

export function AssetPicker({ wallet, assets, target, selected, setSelected, busy, error, fallback, review, refresh }: Props) {
  const [filter, setFilter] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const groups = useMemo(() => groupByChain(assets), [assets])
  const active = groups.find((group) => group.id === filter)
  const count = assets.filter((asset) => selected[assetKey(asset)] !== undefined).length
  const needle = query.trim().toLowerCase()
  const visible = (active ? [active] : groups).map(({ id, name, tokens }) => ({
    id, name, tokens: needle ? tokens.filter((a) =>
      [a.symbol, tokenName(a), a.address, name].some((value) => value.toLowerCase().includes(needle))) : tokens,
  })).filter((g) => g.tokens.length)
  function changeFilter(id: number) {
    setFilter(id)
    setChoosing(false)
  }
  function toggle(tokens: Asset[], clear: boolean) {
    setSelected((previous) => {
      const next = { ...previous }
      for (const a of tokens) {
        const key = assetKey(a)
        if (clear) delete next[key]
        else next[key] ??= 'max'
      }
      return next
    })
  }
  function changeSearch(value: string) {
    setQuery(value)
    if (list.current) list.current.scrollTop = 0
  }
  if (choosing) return <section className="sw-widget sw-picker" aria-label="Select network">
    <Header title="Select network" back={() => setChoosing(false)} />
    <div className="sw-scroll sw-networks">
      {[{ id: 0, name: 'All networks', tokens: assets }, ...groups].map(({ id, name, tokens }) =>
        <button key={id} type="button" aria-pressed={id === (active?.id ?? 0)} onClick={() => changeFilter(id)}>
          <NetworkIcon id={id} name={name} />
          <strong>{name}</strong>
          <small>{countLabel(tokens.length)}</small>
          {id === (active?.id ?? 0) && <Icon name="check" />}
        </button>)}
    </div>
  </section>
  const allVisible = visible.flatMap((group) => group.tokens)
  const canSelectAll = allVisible.length > 0 && allVisible.length <= limit
  const selectLabel = !allVisible.length ? 'No matching tokens' : allVisible.length > limit ? 'Select up to 50 tokens'
    : needle || active ? 'Select ' + allVisible.length + (allVisible.length === 1 ? ' token' : ' tokens')
    : 'Select all tokens'
  const loading = !!busy && !assets.length
  const size = !assets.length && !busy ? ' sw-unavailable' : assets.length <= 2 && !loading ? ' sw-compact' : ''
  return <section className={'sw-widget sw-picker' + size} aria-label="Sweep wallet consolidation">
    <Header title="Select tokens" account={wallet} />
    {assets.length > 0 && <div className="sw-tools">
      <button type="button" className="sw-filter" aria-label={'Select network, ' + (active?.name ?? 'All networks')}
        disabled={!!busy} onClick={() => setChoosing(true)}>
        <NetworkIcon id={active?.id ?? 0} name={active?.name ?? 'All networks'} />
        <span>{active?.name ?? 'All'}</span><Icon name="down" size={15} />
      </button>
      <div className="sw-search">
        <Icon name="search" size={19} />
        <input type="text" placeholder="Search token or address" autoComplete="off" spellCheck={false} aria-label="Search token or address"
          ref={search} value={query} onChange={(e) => changeSearch(e.target.value)} />
        {query && <button type="button" aria-label="Clear search" onClick={() => { changeSearch(''); search.current?.focus() }}>
          <Icon name="close" size={16} />
        </button>}
      </div>
    </div>}
    <div ref={list} className="sw-scroll sw-assets" aria-label="Available tokens" role="region">
      {loading && <div aria-hidden="true" className="sw-loading">
        {[1,2,3,4,5].map((n) => <div key={n}><i /><i /><i /></div>)}
      </div>}
      {!loading && !assets.length && <div className="sw-empty">
        <Icon name="wallet" size={32} />
        <strong>{target ? 'No other supported assets' : 'Balances unavailable'}</strong>
        <span>{target ? 'Try another wallet or refresh your balances.' : 'Check your connection and try again.'}</span>
      </div>}
      {!!assets.length && !visible.length && <div className="sw-empty" role="status">
        <Icon name="search" size={32} /><strong>No matching tokens</strong>
        <button type="button" className="sw-link" onClick={() => { changeSearch(''); changeFilter(0) }}>Show all tokens</button>
      </div>}
      {visible.map(({ id, name, tokens }) => {
        const missing = tokens.filter((a) => selected[assetKey(a)] === undefined).length
        const tooMany = count + missing > limit
        return <section className="sw-group" key={id} aria-label={name}>
          <div className="sw-group-head">
            <NetworkIcon id={id} name={name} />
            <span className="sw-token"><strong>{name}</strong><small>{countLabel(tokens.length)}</small></span>
            <button type="button" disabled={!!busy || tooMany} onClick={() => toggle(tokens, !missing)}>
              {tooMany ? '50 max per sweep' : missing ? 'Select all' : 'Deselect all'}
            </button>
          </div>
          {tokens.map((asset) => {
            const key = assetKey(asset)
            const input = selected[key]
            return <TokenRow key={key} asset={asset} input={input} disabled={!!busy || (count >= limit && input === undefined)}
              toggle={() => toggle([asset], input !== undefined)}
              setInput={(value) => setSelected((previous) => ({ ...previous, [key]: value }))} />
          })}
        </section>
      })}
    </div>
    <div className="sw-bottom">
      {error}{fallback}
      {target && <div className="sw-target">
        <span>You receive</span>
        <div title={target.address}><TokenIcon asset={target} />
          <strong dir="auto">{target.symbol}</strong> on {target.chainName}
        </div>
      </div>}
      <div className="sw-actions">
        {count > 0 && <button className="sw-clear" type="button" disabled={!!busy} onClick={() => setSelected({})}>Clear</button>}
        <button className="sw-primary" type="button" disabled={!!busy || (!count && assets.length > 0 && !canSelectAll)}
          onClick={count ? review : assets.length ? () => toggle(allVisible, false) : refresh}>
          {busy || (count ? 'Review sweep (' + count + ')' : assets.length ? selectLabel : 'Refresh balances')}
        </button>
      </div>
    </div>
  </section>
}
