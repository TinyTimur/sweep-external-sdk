import { afterEach, describe, expect, it, vi } from 'vitest'
import { signWidgetQuote } from '../src/server/index.js'

const target = { chainId: 8453, address: '0x' + 'b'.repeat(40), decimals: 6 }
const walletAddress = '0x' + '1'.repeat(40)
const policy = { partnerId: 'partner', secret: 'test-widget-access-key-' + '0'.repeat(20), widgetId: 'partner-wallet',
  origin: 'https://partner.example', walletAddress, target, depositId: 'order-42', feeBps: 5 }
const source = { chainId: 1, address: '0x' + 'a'.repeat(40), decimals: 18, amount: '21709487132565774001' }
const ctx = { widgetId: policy.widgetId, origin: policy.origin, walletAddress, target, sessionId: 'session-1',
  requestId: 'request-1', sources: [source] }

describe('server widget fee approval', () => {
  afterEach(() => { vi.useRealTimers() })
  it('matches the Sweep server reference vector without exposing credentials', () => {
    vi.useFakeTimers().setSystemTime(1800000000000)
    const approval = signWidgetQuote(policy, { ...ctx, ...{ feeBps: 0, depositId: 'other' } })
    expect(approval).toEqual({ depositId: 'order-42', feeBps: 5, expiresAt: 1800000090000,
      signature: '9da879628f3368aeb8befe66c24395781f02c8a3da06d4f64b0d16c25257ed96' })
    expect(signWidgetQuote({ ...policy, feeBps: 0 }, ctx).signature).not.toEqual(approval.signature)
    expect(signWidgetQuote(policy, { ...ctx, requestId: 'retry' }).signature).not.toEqual(approval.signature)
  })
  it('requires a valid deposit, matching wallet, target, widget and resolved amounts', () => {
    for (const diff of [{ depositId: '' }, { feeBps: -1 }, { feeBps: 0.1 }, { secret: '' }]) {
      expect(() => signWidgetQuote({ ...policy, ...diff }, ctx)).toThrow()
    }
    for (const diff of [{ widgetId: 'other' }, { origin: 'https://example.test' }, { walletAddress: target.address },
      { target: { ...target, chainId: 1 } }, { sources: [] }, { sources: [source, source] },
      { sources: [{ ...target, amount: '5' }] }, { sources: [{ ...source, amount: 'max' }] }]) {
      expect(() => signWidgetQuote(policy, { ...ctx, ...diff })).toThrow()
    }
  })
})
