import type { Selection, Session, WidgetApi, WidgetQuote } from './api.js'
import type { WidgetQuoteAuthorization, WidgetQuoteContext, WidgetQuoteToken } from '../../../src/shared/types.js'

type Authorize = (context: WidgetQuoteContext) => Promise<WidgetQuoteAuthorization>
const token = ({ address, chainId, decimals }: WidgetQuoteToken) => ({ address, chainId, decimals })

export async function signedQuote(api: WidgetApi, session: Session, sources: Selection[], widgetId: string,
  wallet: string, authorize: Authorize, checkWallet: () => Promise<void>): Promise<WidgetQuote> {
  const raw = await api.request<WidgetQuoteContext>('quote-context', session.token, { sources })
  if (raw.widgetId !== widgetId || raw.origin !== window.location.origin || raw.walletAddress !== wallet ||
      raw.target.chainId !== session.target.chainId || raw.target.address !== session.target.address ||
      raw.target.decimals !== session.target.decimals || typeof raw.sessionId !== 'string' || typeof raw.requestId !== 'string' ||
      raw.sources.length !== sources.length || raw.sources.some((s, i) => {
        const input = sources[i]!
        return s.chainId !== input.chainId || s.address !== input.address.toLowerCase() ||
          typeof s.amount !== 'string' || !/^[1-9]\d{0,77}$/.test(s.amount) ||
          (input.amount !== 'max' && s.amount !== input.amount)
      })) throw new Error('The requested assets or wallet changed. Refresh balances.')
  await checkWallet()
  // Never forward a Sweep bearer token, balance discovery response or wallet grant.
  const approval = await authorize({
    widgetId, origin: raw.origin, walletAddress: wallet, sessionId: raw.sessionId, requestId: raw.requestId,
    target: token(raw.target), sources: raw.sources.map(s => ({ ...token(s), amount: s.amount })),
  })
  await checkWallet()
  if (!approval || !Number.isSafeInteger(approval.feeBps) || approval.feeBps < 0 || approval.feeBps > 10000 ||
      !Number.isSafeInteger(approval.expiresAt) || approval.expiresAt <= Date.now() ||
      typeof approval.signature !== 'string' || !/^[0-9a-f]{64}$/.test(approval.signature) ||
      typeof approval.depositId !== 'string') throw new Error('Partner fee approval is missing or expired. Please retry.')
  const { depositId, feeBps, expiresAt, signature } = approval
  const quote = await api.request<WidgetQuote>('quote', session.token, {
    sources: raw.sources, authorization: { depositId, feeBps, expiresAt, signature },
  }, raw.requestId)
  if (quote.feeBps !== feeBps) throw new Error('The partner fee changed. Request a new quote.')
  if (quote.quoteStatus === 'ready') {
    const quoted = quote.allocationPlan.legs.flatMap(leg => leg.sourceAllocations)
    if (quoted.length !== raw.sources.length || raw.sources.some(s => !quoted.some(a =>
      a.chainId === s.chainId && a.decimals === s.decimals && a.address.toLowerCase() === s.address && a.allocatedRawAmount === s.amount))) {
      throw new Error('The quote no longer matches the approved amounts. Refresh balances.')
    }
  }
  return quote
}
