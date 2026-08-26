/**
 * Compile-time contract fixtures.
 *
 * These assertions are checked by `npm run typecheck` (and by vitest's own
 * transform). They exist because `tsc` otherwise only proves that the SDK is
 * self-consistent, not that it matches the canonical v1 contract: every
 * fixture below encodes one required/optional/nullable decision taken from
 * `docs/b2b/external-v1.openapi.json` in the Sweep runtime repository.
 *
 * Positive fixtures are annotated literals: dropping a contract field, or
 * making a present-and-nullable field absent, stops them compiling. Negative
 * fixtures go through `assertRejected`, which fails to instantiate the moment
 * an invalid shape becomes assignable — a type-level assertion rather than a
 * line-anchored `@ts-expect-error`, so it cannot silently drift out of place.
 */

import { describe, expect, it } from 'vitest'
import type {
  ChainAction,
  ChainTransaction,
  PerChainStatus,
  PrepareRequest,
  PrepareResponse,
  QuoteRequest,
  QuoteResponse,
  SelectedPlan,
  StatusResponse,
  SubmittedRequest,
  Target,
  WebhookPayload,
} from '../src/shared/types.js'

/** True only when `Candidate` is assignable to the contract type `Shape`. */
type Accepts<Candidate, Shape> = Candidate extends Shape ? true : false

/**
 * Compiles only while the supplied `Accepts<...>` is `false`, i.e. while the
 * contract type still rejects the candidate shape.
 */
const assertRejected = <_Rejected extends false>(): void => {}

/**
 * The mirror of `assertRejected`. Every negative fixture below is a valid
 * shape minus one contract field, so these keep the negatives honest: if
 * `Accepts` ever collapsed to `false`, the rejections would pass vacuously
 * and these acceptances would fail.
 */
const assertAccepted = <_Accepted extends true>(): void => {}

/* ------------------------------- requests ------------------------------- */

/** `recipient` is optional: the runtime defaults it to `walletAddress`. */
const quoteWithoutRecipient: QuoteRequest = {
  walletAddress: '0x1111111111111111111111111111111111111111',
  sources: [
    {
      chainId: 8453,
      address: '0x0000000000000000000000000000000000000000',
      amount: '1000000000000000',
      decimals: 18,
    },
  ],
  target: {
    chainId: 42161,
    address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    targetToken: {
      address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      decimals: 6,
    },
  },
}

/** Multi-output: `allocationPercent` per target, `usdValue` on every source. */
const multiOutputQuote: QuoteRequest = {
  walletAddress: '0x1111111111111111111111111111111111111111',
  sources: [
    {
      chainId: 8453,
      address: '0x0000000000000000000000000000000000000000',
      amount: '1000000000000000',
      decimals: 18,
      usdValue: '3.21',
    },
  ],
  targets: [
    {
      id: 'usdc',
      chainId: 42161,
      address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      allocationPercent: 60,
      targetToken: {
        address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
        decimals: 6,
      },
    },
    {
      id: 'weth',
      chainId: 42161,
      address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
      allocationPercent: 40,
      targetToken: {
        address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
        decimals: 18,
      },
    },
  ],
}

const usdSource = { chainId: 1, address: '0x0', amount: '1', decimals: 18, usdValue: '1' }
const bareTarget = { chainId: 1, address: '0x0', targetToken: { address: '0x0', decimals: 6 } }

/** Exactly one of `target` / `targets` may be present. */
const bothTargetForms = {
  walletAddress: '0x1',
  sources: [usdSource],
  target: bareTarget,
  targets: [{ ...bareTarget, allocationPercent: 100 }],
}
assertRejected<Accepts<typeof bothTargetForms, QuoteRequest>>()

/** `targets[]` entries carry a portfolio quota. */
const multiWithoutAllocation = {
  walletAddress: '0x1',
  sources: [usdSource],
  targets: [bareTarget],
}
assertRejected<Accepts<typeof multiWithoutAllocation, QuoteRequest>>()

/** Multi-output intents require `usdValue` on every source. */
const multiWithoutSourceUsdValue = {
  walletAddress: '0x1',
  sources: [{ chainId: 1, address: '0x0', amount: '1', decimals: 18 }],
  targets: [{ ...bareTarget, allocationPercent: 100 }],
}
assertRejected<Accepts<typeof multiWithoutSourceUsdValue, QuoteRequest>>()

/** Neither form is not a quote either. */
const noTargetForm = { walletAddress: '0x1', sources: [usdSource] }
assertRejected<Accepts<typeof noTargetForm, QuoteRequest>>()

/** The same literal with the defect repaired must be accepted. */
const repairedMultiQuote = {
  walletAddress: '0x1',
  sources: [usdSource],
  targets: [{ ...bareTarget, allocationPercent: 100 }],
}
assertAccepted<Accepts<typeof repairedMultiQuote, QuoteRequest>>()

/** An absent prepare body is valid, and `callbackUrl` is accepted. */
const emptyPrepare: PrepareRequest = {}
const prepareWithCallback: PrepareRequest = {
  callbackUrl: 'https://partner.example/sweep/webhook',
  walletContext: { walletCapabilities: {} },
}

/** Evidence may be reported before the signature exists. */
const submittedWithoutSignature: SubmittedRequest = {
  chainResults: [{ chainId: 8453, txHashes: [`0x${'a'.repeat(64)}`] }],
}

const submittedWithQuoteResults: SubmittedRequest = {
  submittedAt: 1750000000000,
  walletAuthorization: { signature: `0x${'b'.repeat(130)}` },
  chainResults: [
    {
      chainId: 8453,
      bundleId: null,
      quoteResults: [{ quoteIndex: 0, sourceTxHash: null, txHashes: [] }],
    },
  ],
}

/* ------------------------------- responses ------------------------------ */

const target: Target = {
  id: 'output-1',
  chainId: 42161,
  address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  allocationPercent: 100,
  targetToken: {
    address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    chainId: 42161,
    symbol: 'USDC',
    decimals: 6,
    priceUSD: null,
  },
}

const selectedPlan: SelectedPlan = {
  isFullPlan: true,
  coveredSliceCount: 1,
  totalSliceCount: 1,
  providerSet: ['relay'],
  legs: [
    {
      outputTargetId: 'output-1',
      routeId: 'relay:output-1',
      provider: 'relay',
      target,
      coveredSliceCount: 1,
      totalSliceCount: 1,
      requiredQuoteCount: 1,
      noopSliceCount: 0,
      isFullRoute: true,
      summary: {
        expectedOutputRaw: '9950000',
        minimumOutputRaw: '9900000',
        expectedOutputAmount: '9.95',
        minimumOutputAmount: '9.90',
        output: {
          chainId: 42161,
          tokenAddress: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
          symbol: 'USDC',
          decimals: 6,
        },
        totalOutputUsd: null,
      },
      failedSources: [],
    },
  ],
  summary: { totalOutputUsd: null, timeEstimate: null },
}

const quoteResponse: QuoteResponse = {
  apiVersion: '1',
  quoteStatus: 'ready',
  intentSessionId: 'sess_1',
  expiresAt: '2026-01-01T00:00:00.000Z',
  coverageMode: 'full',
  allocationPlan: {
    legs: [{ outputTargetId: 'output-1', target, sourceAllocations: [] }],
  },
  selectedPlan,
  failedSources: [],
  routeEvaluations: [
    {
      outputTargetId: 'output-1',
      quoteStatus: 'ready',
      selectedRouteId: 'relay:output-1',
      evaluations: [],
    },
  ],
}

/** `allocationPlan` and `routeEvaluations` are required response fields. */
const quoteWithoutPlans = {
  apiVersion: '1' as const,
  quoteStatus: 'ready' as const,
  intentSessionId: 'sess_1',
  expiresAt: '2026-01-01T00:00:00.000Z',
  coverageMode: 'full' as const,
  selectedPlan: null,
  failedSources: [],
}
assertRejected<Accepts<typeof quoteWithoutPlans, QuoteResponse>>()

/** `selectedPlan` is present-and-nullable, never absent. */
const quoteWithAbsentSelectedPlan = { ...quoteResponse, selectedPlan: undefined }
assertRejected<Accepts<typeof quoteWithAbsentSelectedPlan, QuoteResponse>>()

/** `SelectedPlan` carries the slice coverage counters. */
const planWithoutSliceCounts = {
  isFullPlan: true,
  providerSet: ['relay'],
  legs: [],
  summary: {},
}
assertRejected<Accepts<typeof planWithoutSliceCounts, SelectedPlan>>()

const chainAction: ChainAction = {
  chainId: 8453,
  provider: 'relay',
  submitMethod: 'sendTransaction',
  atomicRequired: false,
  calls: null,
  transactions: [
    {
      to: '0x2222222222222222222222222222222222222222',
      data: '0x',
      value: '0',
      gas: null,
      callId: 'call-0',
      chainId: 8453,
      callIndex: 0,
      quoteIndex: 0,
    },
  ],
  transactionCount: 1,
  quoteCount: 1,
  quotePlans: [
    {
      provider: 'relay',
      callCount: 1,
      callStart: 0,
      quoteIndex: 0,
      outputTargetId: 'output-1',
      transactionCount: 1,
    },
  ],
  perLegPreview: [
    {
      legIndex: 0,
      provider: 'relay',
      outputSymbol: 'USDC',
      sourceTokens: [
        {
          chain: 'Base',
          amount: '0.001',
          symbol: 'ETH',
          address: '0x0000000000000000000000000000000000000000',
          rawAmount: '1000000000000000',
        },
      ],
      sourceChainId: 8453,
      outputTargetId: 'output-1',
      expectedOutputAmount: '9.95',
      expectedOutputFormatted: '9.95 USDC',
    },
  ],
}

/** `provider`, `quotePlans` and `perLegPreview` are required. */
const chainActionWithoutProvider = {
  chainId: 8453,
  submitMethod: 'sendTransaction' as const,
  atomicRequired: false,
  calls: null,
  transactions: null,
  transactionCount: 0,
  quoteCount: 0,
}
assertRejected<Accepts<typeof chainActionWithoutProvider, ChainAction>>()

/** A prepared transaction always carries data, value and its call identity. */
const looseTransaction = { to: '0x2', gas: null }
assertRejected<Accepts<typeof looseTransaction, ChainTransaction>>()

const prepareResponse: PrepareResponse = {
  apiVersion: '1',
  attemptId: 'att_1',
  intentSessionId: 'sess_1',
  status: 'prepared',
  expiresAt: '2026-01-01T00:00:00.000Z',
  evidenceDeadlineAt: '2026-01-01T00:15:00.000Z',
  chainActions: [chainAction],
  walletAuthorization: {
    domain: { name: 'Sweep External Intent', version: '1' },
    types: {
      SweepExecutionAuthorization: [{ name: 'partnerId', type: 'string' }],
    },
    primaryType: 'SweepExecutionAuthorization',
    message: {
      partnerId: 'partner_1',
      intentSessionId: 'sess_1',
      attemptId: 'att_1',
      wallet: '0x1111111111111111111111111111111111111111',
      recipient: '0x1111111111111111111111111111111111111111',
      executionCommitment: `0x${'c'.repeat(64)}`,
      nonce: `0x${'d'.repeat(64)}`,
      expiresAt: '1750000000',
    },
  },
}

/** walletAuthorization is nullable in the contract. */
const prepareWithoutAuthorization: PrepareResponse = {
  apiVersion: '1',
  attemptId: 'att_1',
  intentSessionId: 'sess_1',
  status: 'prepared',
  expiresAt: '2026-01-01T00:00:00.000Z',
  chainActions: [],
  walletAuthorization: null,
}

const perChainStatus: PerChainStatus = {
  chainId: 8453,
  provider: 'relay',
  submitMethod: 'sendTransaction',
  atomicRequired: false,
  status: 'settled',
  txHashes: [`0x${'a'.repeat(64)}`],
  bundleId: null,
  legs: [
    {
      legIndex: 0,
      outputTargetId: 'output-1',
      provider: 'relay',
      sourceChainId: 8453,
      sourceTokens: [],
      outputSymbol: 'USDC',
      status: 'settled',
      txHash: null,
    },
  ],
}

const statusResponse: StatusResponse = {
  apiVersion: '1',
  attemptId: 'att_1',
  intentSessionId: 'sess_1',
  partnerId: 'partner_1',
  walletAddress: '0x1111111111111111111111111111111111111111',
  recipient: '0x1111111111111111111111111111111111111111',
  status: 'settled',
  expiresAt: null,
  evidenceDeadlineAt: null,
  submittedAt: null,
  perChainStatus: [perChainStatus],
  settledOutputs: [
    {
      chainId: 42161,
      symbol: 'USDC',
      amount: '9.950000000000000000',
      amountBasis: 'estimated',
      txHash: null,
    },
  ],
  latestProviderTracking: [
    { logicalKey: 'leg-0', provider: 'relay', trackingContext: { requestId: 'r1' } },
  ],
}

/** `latestProviderTracking` is a required status field. */
const statusWithoutTracking = { ...statusResponse, latestProviderTracking: undefined }
assertRejected<Accepts<typeof statusWithoutTracking, StatusResponse>>()

/** Per-chain status carries provider, submit method, atomicity and legs. */
const thinChainStatus = {
  chainId: 8453,
  status: 'settled',
  txHashes: [],
  bundleId: null,
}
assertRejected<Accepts<typeof thinChainStatus, PerChainStatus>>()
assertAccepted<Accepts<typeof perChainStatus, PerChainStatus>>()

const webhookPayload: WebhookPayload = {
  eventId: 'evt_1',
  event: 'settled',
  occurredAt: '2026-01-01T00:00:00.000Z',
  attemptId: 'att_1',
  intentSessionId: 'sess_1',
  partnerId: 'partner_1',
  status: 'settled',
  currentStatus: 'settled',
  walletAddress: '0x1111111111111111111111111111111111111111',
  recipient: '0x1111111111111111111111111111111111111111',
  submittedAt: 1750000000000,
  perChainStatus: [perChainStatus],
  settledOutputs: [],
}

/* -------------------------------- harness ------------------------------- */

describe('v1 contract shapes', () => {
  it('accepts every request form the contract allows', () => {
    expect(quoteWithoutRecipient.walletAddress).toBeTypeOf('string')
    expect(multiOutputQuote.targets?.length).toBe(2)
    expect(emptyPrepare).toEqual({})
    expect(prepareWithCallback.callbackUrl).toContain('https://')
    expect(submittedWithoutSignature.walletAuthorization).toBeUndefined()
    expect(submittedWithQuoteResults.chainResults[0]?.quoteResults?.length).toBe(1)
  })

  it('requires every response field the contract marks required', () => {
    expect(quoteResponse.allocationPlan.legs).toHaveLength(1)
    expect(quoteResponse.routeEvaluations).toHaveLength(1)
    expect(selectedPlan.coveredSliceCount).toBe(1)
    expect(chainAction.quotePlans).toHaveLength(1)
    expect(prepareResponse.walletAuthorization?.primaryType).toBe(
      'SweepExecutionAuthorization'
    )
    expect(prepareWithoutAuthorization.walletAuthorization).toBeNull()
    expect(statusResponse.latestProviderTracking).toHaveLength(1)
    expect(webhookPayload.perChainStatus[0]?.legs).toHaveLength(1)
  })
})
