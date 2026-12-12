// Partner server only. Mount at POST /api/widget-authorization after session,
// CSRF and rate-limit middleware. Never serve this file as browser code.
import { signWidgetQuote } from 'sweep-external-sdk/server'

export function widgetAuthorization({ partnerId, secret, widgetId, origin, target, authorizedDeposit }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (req.get('Origin') !== origin || !req.is('application/json')) return res.sendStatus(403)
    // Resolve the current deposit from the authenticated user. Check ownership,
    // status, allowed assets and raw amounts. The client cannot choose the price.
    // Return null on denial. A refresh may request another quote for that deposit.
    const deposit = await authorizedDeposit(req.user, req.body?.sources)
    if (!deposit) return res.sendStatus(403)
    try {
      return res.json(signWidgetQuote({
        partnerId, secret, widgetId, origin, target,
        walletAddress: deposit.verifiedWallet, depositId: deposit.opaqueId, feeBps: deposit.feeBps,
      }, req.body))
    } catch {
      return res.sendStatus(403)
    }
  }
}
