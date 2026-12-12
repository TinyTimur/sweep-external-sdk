import { createHmac } from 'node:crypto'
import type { WidgetQuoteAuthorization, WidgetQuoteContext, WidgetQuoteToken } from '../shared/types.js'

/** Populate exclusively from trusted server configuration and the authenticated deposit. */
export interface WidgetQuotePolicy {
  partnerId: string
  secret: string
  widgetId: string
  origin: string
  walletAddress: string
  target: WidgetQuoteToken
  depositId: string
  feeBps: number
}

const id = (v: string) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v)
const address = (v: string) => typeof v === 'string' && /^0x[0-9a-f]{40}$/.test(v)
const validToken = (t: WidgetQuoteToken) =>
  Number.isSafeInteger(t?.chainId) && t.chainId > 0 && address(t.address) &&
  Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 255

/**
 * Server only. Authenticate the user and check the deposit and selected assets
 * against your business rules first. A quote approval is never proof of payment.
 */
export function signWidgetQuote(policy: WidgetQuotePolicy, context: WidgetQuoteContext): WidgetQuoteAuthorization {
  const { partnerId, secret, depositId, feeBps } = policy
  if (typeof partnerId !== 'string' || !partnerId.trim() || typeof secret !== 'string' || !secret.trim() ||
      typeof depositId !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(depositId) ||
      !Number.isSafeInteger(feeBps) || feeBps < 0 || feeBps > 10000) {
    throw new Error('Invalid partner credentials or deposit terms.')
  }
  const t = context?.target
  if (!id(context?.widgetId) || !id(context.sessionId) || !id(context.requestId) ||
      context.widgetId !== policy.widgetId || typeof context.origin !== 'string' || context.origin !== policy.origin ||
      !address(context.walletAddress) || context.walletAddress !== policy.walletAddress.toLowerCase() ||
      !validToken(t) || t.chainId !== policy.target.chainId || t.address !== policy.target.address.toLowerCase() ||
      t.decimals !== policy.target.decimals || !Array.isArray(context.sources) ||
      context.sources.length < 1 || context.sources.length > 50) {
    throw new Error('Quote does not match the authorized deposit.')
  }
  const seen = new Set([t.chainId + ':' + t.address])
  const inputs = context.sources.map(s => {
    if (!validToken(s) || typeof s.amount !== 'string' || !/^[1-9]\d{0,77}$/.test(s.amount) ||
        seen.has(s.chainId + ':' + s.address)) throw new Error('Invalid quote sources.')
    seen.add(s.chainId + ':' + s.address)
    return [s.chainId, s.address, s.decimals, s.amount]
  })
  const expiresAt = Date.now() + 90_000
  const message = [partnerId, context.widgetId, context.origin, context.walletAddress, context.sessionId, context.requestId,
    [t.chainId, t.address, t.decimals], inputs, depositId, feeBps, expiresAt]
  const signature = createHmac('sha256', secret).update('sweep.widget.quote.v1\0')
    .update(JSON.stringify(message)).digest('hex')
  return { depositId, feeBps, expiresAt, signature }
}
