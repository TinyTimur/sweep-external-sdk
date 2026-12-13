import { useState } from 'react'
import type { Asset, Target } from './api.js'

export const assetKey = (a: Pick<Asset, 'chainId' | 'address'>) => a.chainId + ':' + a.address.toLowerCase()
export const short = (value: string) => value.slice(0, 6) + '…' + value.slice(-4)
export const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })

const paths = {
  close: 'M5 5l14 14M19 5 5 19',
  back: 'M14.5 5 7.5 12l7 7',
  down: 'M6 9l6 6 6-6',
  check: 'm4.5 12.5 5 5 10-11',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5 5',
  copy: 'M9 8h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm-5 8V5a1 1 0 0 1 1-1h11',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  link: 'M6 18 18 6M7 6h11v11',
  alert: 'M12 6v8M12 18v.1',
  wallet: 'M19 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2m2 4h-5a2 2 0 0 0 0 4h5',
}
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name === 'check' ? 2.6 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}

// Local display metadata from Sweep's chain catalog. Never infer a known token from a ticker alone.
const tokens: Record<string, string> = {
  '1:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 'WETH',
  '1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC',
  '1:0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT',
  '1:0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': 'WBTC',
  '1:0x6b175474e89094c44da98b954eedeac495271d0f': 'DAI',
  '8453:0x4200000000000000000000000000000000000006': 'WETH',
  '8453:0xfde4c96c8593536e31f229ea8f37b2ada2699bb2': 'USDT',
  '8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC',
  '8453:0x0555e30da8f98308edb960aa94c0db47230d2b9c': 'WBTC',
  '42161:0x82af49447d8a07e3bd95bd0d56f35241523fbab1': 'WETH',
  '42161:0xaf88d065e77c8cc2239327c5edb3a432268e5831': 'USDC',
  '42161:0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': 'USDT',
  '42161:0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f': 'WBTC',
  '10:0x4200000000000000000000000000000000000006': 'WETH',
  '10:0x0b2c639c533813f4aa9d7837caf62653d097ff85': 'USDC',
  '10:0x94b008aa00579c1307b0ef2c499ad98a8ce58e58': 'USDT',
  '10:0x4200000000000000000000000000000000000042': 'OP',
  '59144:0x176211869ca2b568f2a7d4ee941e073a821ee1ff': 'USDC',
  '59144:0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f': 'WETH',
  '59144:0xa219439258ca9da29e9cc4ce5596924745e12b93': 'USDT',
  '137:0x3c499c542cef5e3811e1192ce70d8cc03d5c3359': 'USDC',
  '137:0x1bfd67037b42cf73acf2047067bd4f2c47d9bfd6': 'WBTC',
  '137:0xc2132d05d31c914a87c6611c10748aeb04b58e8f': 'USDT',
  '56:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 'USDC',
  '56:0x55d398326f99059ff775485246999027b3197955': 'USDT',
  '56:0x0555e30da8f98308edb960aa94c0db47230d2b9c': 'WBTC',
  '43114:0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e': 'USDC',
  '80094:0x2f6f07cdcf3588944bf4c42ac74ff24bf56e7590': 'WETH',
  '80094:0x549943e04f40284185054145c6e4e9568c1d3241': 'USDC',
  '167000:0xa51894664a773981c6c112c43ce576f315d5b1b6': 'WETH',
  '534352:0x5300000000000000000000000000000000000004': 'WETH',
  '130:0x078d782b760474a361dda0af3839290b0ef57ad6': 'USDC',
  '130:0x4200000000000000000000000000000000000006': 'WETH',
  '7777777:0x4200000000000000000000000000000000000006': 'WETH',
}
const names: Record<string, string> = {
  USDC: 'USD Coin', USDT: 'Tether USD', DAI: 'Dai Stablecoin', OP: 'Optimism',
  WETH: 'Wrapped Ether', WBTC: 'Wrapped BTC', ETH: 'Ether', BNB: 'BNB', POL: 'Polygon', AVAX: 'Avalanche',
}
const native: Record<number, string> = {
  1: 'ETH', 10: 'ETH', 56: 'BNB', 130: 'ETH', 137: 'POL', 8453: 'ETH', 42161: 'ETH',
  43114: 'AVAX', 59144: 'ETH', 167000: 'ETH', 534352: 'ETH', 747474: 'ETH', 7777777: 'ETH',
}
const zero = '0x0000000000000000000000000000000000000000'
function knownSymbol(asset: Target) {
  const symbol = asset.address === zero ? native[asset.chainId] : tokens[assetKey(asset)]
  return symbol === asset.symbol ? symbol : undefined
}

export function tokenName(asset: Target) {
  const symbol = knownSymbol(asset)
  return (symbol && names[symbol]) || (asset.address === zero ? 'Native token' : short(asset.address))
}

const networks = new Set([1, 10, 56, 137, 8453, 42161, 43114, 42220, 59144, 80094, 167000, 534352, 747474, 7777777])
export function NetworkIcon({ id, name }: { id: number; name: string }) {
  return <span aria-hidden="true" className="sw-chain" data-chain={id}>
    {id && !networks.has(id) ? name.slice(0, 1).toUpperCase() : null}
  </span>
}

export function TokenIcon({ asset }: { asset: Target & { logoUrl?: string | null } }) {
  const [failed, setFailed] = useState('')
  const symbol = knownSymbol(asset)
  const src = asset.logoUrl
  return <span className="sw-coin" aria-hidden="true">
    <span className="sw-coin-logo" data-token={symbol}>
      {!symbol && (src && src !== failed
        ? <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(src)} />
        : asset.symbol.slice(0, 2))}
    </span>
    <NetworkIcon id={asset.chainId} name={asset.chainName} />
  </span>
}
