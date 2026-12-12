import type { ChainMetadata, Eip1193Provider, PrepareResponse, QuoteResponse, StatusResponse } from '../../../src/browser/index.js'

export interface WidgetProvider extends Eip1193Provider {
  on?(event: string, handler: (...args: unknown[]) => void): void
  removeListener?(event: string, handler: (...args: unknown[]) => void): void
}
export interface Asset {
  chainId: number
  chainName: string
  address: string
  symbol: string
  decimals: number
  displayAmount: string
  rawAmount: string | null
  usdValue: number
  logoUrl: string | null
}
export type Target = Pick<Asset, 'chainId' | 'chainName' | 'address' | 'symbol' | 'decimals'>
export type Session = { feeMode?: 'fixed' | 'signed' | 'free'; walletAddress: string; token: string; tokenExpiresAt: string; target: Target }
export type WidgetQuote = QuoteResponse & { token: string; feeBps?: number }
export type Prepared = PrepareResponse & {
  statusToken?: string
  token: string
  networks: Array<{ chainId: number; network: ChainMetadata | null; contract: boolean }>
}
export type Selection = { chainId: number; address: string; amount: string }
export type Status = StatusResponse

export class WidgetApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message) }
}

export class WidgetApi {
  readonly base: string
  constructor(widgetId: string, origin = 'https://app.trysweep.finance') {
    if (!/^[\w-]{1,80}$/.test(widgetId)) throw new Error('Invalid Sweep widget ID.')
    const url = new URL(origin)
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
        url.username || url.password) throw new Error('Use HTTPS for the Sweep API.')
    this.base = url.origin + '/api/widget/v1/' + widgetId
  }

  async request<T>(path: string, token?: string, body?: unknown, key?: string): Promise<T> {
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = 'Bearer ' + token
    const json = body === undefined ? undefined : JSON.stringify(body)
    if (json !== undefined) headers['Content-Type'] = 'application/json'
    if (key) headers['Idempotency-Key'] = key
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(this.base + '/' + path, { method: json === undefined ? 'GET' : 'POST',
          headers, ...(json === undefined ? {} : { body: json }), credentials: 'omit', cache: 'no-store',
          redirect: 'error', signal: AbortSignal.timeout(35_000) })
        const data = await res.json()
        if (!res.ok) throw new WidgetApiError(res.status, data?.code, data?.message || 'Sweep request failed.')
        return data as T
      } catch (error) {
        if (!key || attempt > 0 || (error instanceof WidgetApiError && error.status < 500)) throw error
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
    }
  }
}
