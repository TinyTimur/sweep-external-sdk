/**
 * Transport types for the frozen External API v1 contract.
 *
 * Canonical source (ADR-042): `docs/b2b/external-v1.openapi.json` in the Sweep
 * runtime repository. The copy published under the documentation site is a
 * one-way mirror and is NOT the contract; do not reconcile these types against
 * it. Every interface below mirrors one `components.schemas` entry: a property
 * is optional here exactly when the schema omits it from `required`, and it is
 * `| null` exactly when the schema types it as nullable.
 *
 * Response types are closed. The API may add informational fields over time
 * (see the quote reference); read an undocumented field through an explicit
 * cast rather than by loosening these declarations, so that a real contract
 * change stays visible instead of silently type-checking.
 */

/** `components.schemas.ApiVersion` — a v1 payload always carries `"1"`. */
export type ApiVersion = '1'

export type ProviderName = 'relay' | 'across' | 'mayan' | 'symbiosis' | 'fly'

/**
 * A newly created quote is `ready`, `partial_only` or `unavailable`.
 * `expired` is returned only when replaying the Idempotency-Key of a quote
 * whose `expiresAt` has passed; treat it as dead and start a new quote.
 */
export type QuoteStatus = 'ready' | 'partial_only' | 'unavailable' | 'expired'

export type CoverageMode = 'full' | 'partial' | 'none'

export type AttemptStatus =
  | 'prepared'
  | 'wallet_submitted'
  | 'provider_pending'
  | 'settled'
  | 'failed'
  | 'expired'

export type WebhookEvent =
  | 'wallet_submitted'
  | 'provider_pending'
  | 'settled'
  | 'failed'

export type AmountBasis = 'actual' | 'estimated'

export type SubmitMethod = 'sendTransaction' | 'wallet_sendCalls'

/* ------------------------------------------------------------------ *
 * POST /intents/quote — request
 * ------------------------------------------------------------------ */

/** `components.schemas.SourceInput`. */
export interface SourceInput {
  chainId: number
  /** Token contract address; the zero address for a native asset. */
  address: string
  /** Positive base-10 uint256 raw-unit string. */
  amount: string
  symbol?: string
  decimals: number
  usdValue?: string
}

/** A source usable in the multi-output form, where `usdValue` is mandatory. */
export interface SourceInputWithUsdValue extends SourceInput {
  usdValue: string
}

/**
 * The `targetToken` carried by a quote REQUEST. This is not the response-side
 * `TargetToken`: the request form has no `chainId` and no required `symbol`.
 */
export interface TargetTokenInput {
  /** Must equal the enclosing target's `address`. */
  address: string
  symbol?: string
  decimals: number
  priceUSD?: string
}

/** `components.schemas.TargetInput` — the single-output (`target`) form. */
export interface TargetInput {
  /** Defaults to `output-1` when omitted. */
  id?: string
  chainId: number
  address: string
  /** Ignored in the single-output form, which is always 100%. */
  allocationPercent?: number
  targetToken: TargetTokenInput
}

/**
 * An element of the multi-output `targets[]` form. `allocationPercent` is a
 * portfolio-USD quota and is required here; the values must sum to exactly 100.
 */
export interface MultiTargetInput extends TargetInput {
  allocationPercent: number
}

interface QuoteRequestBase {
  walletAddress: string
  /** Defaults to `walletAddress` when omitted. */
  recipient?: string
  /** 1–50 entries. */
  sources: SourceInput[]
  /** 1–10,000; omission means 50. Zero is rejected — omit instead. */
  slippageBps?: number
  allowPartial?: boolean
  /** Omission means all providers enabled for the partner. */
  allowedProviders?: ProviderName[]
  /** 1,000–18,000 ms. */
  maxWaitMs?: number
  /** Integer integrator markup in bps; bounded by the partner-configured cap. */
  feeBps?: number
  callbackUrl?: string
}

/** Single-output intent: exactly one of `target` / `targets` per request. */
export interface SingleOutputQuoteRequest extends QuoteRequestBase {
  target: TargetInput
  targets?: never
}

/** Multi-output intent: every source must carry `usdValue`. */
export interface MultiOutputQuoteRequest extends QuoteRequestBase {
  target?: never
  targets: MultiTargetInput[]
  sources: SourceInputWithUsdValue[]
}

/** `components.schemas.QuoteRequest`. */
export type QuoteRequest = SingleOutputQuoteRequest | MultiOutputQuoteRequest

/* ------------------------------------------------------------------ *
 * POST /intents/quote — response
 * ------------------------------------------------------------------ */

/** `components.schemas.TargetToken` — the response-side target token. */
export interface TargetToken {
  address: string
  chainId: number
  symbol: string
  decimals: number
  logoUrl?: string
  priceUSD?: string | null
}

/** `components.schemas.Target` — a resolved output target. */
export interface Target {
  id: string
  chainId: number
  address: string
  allocationPercent: number
  targetToken: TargetToken
}

/** `components.schemas.SourceAllocation`. */
export interface SourceAllocation {
  inputTokenIndex: number
  chainId: number
  address: string
  symbol: string
  decimals: number
  logoUrl?: string
  allocatedRawAmount: string
  allocatedAmount: string
  allocatedUsdValue?: string | null
  isNoop: boolean
  isSameSymbolRoute: boolean
}

export interface AllocationPlanLeg {
  outputTargetId: string
  target: Target
  sourceAllocations: SourceAllocation[]
}

/** `components.schemas.AllocationPlan` — which source funds which output. */
export interface AllocationPlan {
  legs: AllocationPlanLeg[]
}

/** `components.schemas.LegOutputRef`. */
export interface LegOutputRef {
  chainId: number
  tokenAddress: string
  symbol: string
  decimals: number
}

/** `components.schemas.LegEconomicSummary`. */
export interface LegEconomicSummary {
  expectedOutputRaw: string | null
  minimumOutputRaw: string | null
  expectedOutputAmount: string | null
  minimumOutputAmount: string | null
  output: LegOutputRef
  totalOutputUsd?: number | null
  totalFeeUsd?: number | null
  totalLossUsd?: number | null
  timeEstimate?: number | null
}

/** `components.schemas.FailedSource`. */
export interface FailedSource {
  outputTargetId: string
  provider: ProviderName | null
  inputTokenIndex?: number | null
  symbol: string
  address: string
  chainId: number
  amount?: string | null
  logoUrl?: string
  /**
   * Open set; documented values include `no_allowed_provider`,
   * `provider_unavailable`, `route_unavailable`, `same_chain_unsupported`
   * and `provider_timeout`.
   */
  reasonCode: string
  reason: string
}

/** `components.schemas.SelectedPlanLeg`. */
export interface SelectedPlanLeg {
  outputTargetId: string
  routeId: string
  provider: string
  target: Target
  coveredSliceCount: number
  totalSliceCount: number
  requiredQuoteCount: number
  noopSliceCount: number
  isFullRoute: boolean
  summary: LegEconomicSummary
  failedSources: FailedSource[]
}

/** The inline `summary` of `components.schemas.SelectedPlan`. */
export interface PlanSummary {
  totalOutputUsd?: number | null
  totalFeeUsd?: number | null
  totalLossUsd?: number | null
  timeEstimate?: number | null
}

/** `components.schemas.SelectedPlan`. */
export interface SelectedPlan {
  isFullPlan: boolean
  coveredSliceCount: number
  totalSliceCount: number
  providerSet: string[]
  legs: SelectedPlanLeg[]
  summary: PlanSummary
}

/** `components.schemas.RouteEvaluationEntry` — one candidate route. */
export interface RouteEvaluationEntry {
  outputTargetId: string
  routeId: string
  provider: string
  coveredSliceCount: number
  totalSliceCount: number
  requiredQuoteCount?: number
  noopSliceCount?: number
  isFullRoute: boolean
  availability: string
  isSelected: boolean
  isBestReturn?: boolean
  isFastest?: boolean
  expectedOutputRaw?: string | null
  minimumOutputRaw?: string | null
  expectedOutputAmount?: string | null
  minimumOutputAmount?: string | null
  output?: LegOutputRef | null
  totalOutputUsd?: number | null
  totalFeeUsd?: number | null
  totalLossUsd?: number | null
  timeEstimate?: number | null
  failedSources: FailedSource[]
  rejectedQuoteCount?: number
}

/** `components.schemas.RouteEvaluationGroup` — evaluations for one output. */
export interface RouteEvaluationGroup {
  outputTargetId: string
  quoteStatus: QuoteStatus
  selectedRouteId: string | null
  evaluations: RouteEvaluationEntry[]
}

/** `components.schemas.QuoteResponse`. */
export interface QuoteResponse {
  apiVersion: ApiVersion
  quoteStatus: QuoteStatus
  intentSessionId: string
  expiresAt: string
  coverageMode: CoverageMode
  allocationPlan: AllocationPlan
  /** Always present; `null` when no route set could be selected. */
  selectedPlan: SelectedPlan | null
  failedSources: FailedSource[]
  routeEvaluations: RouteEvaluationGroup[]
}

/* ------------------------------------------------------------------ *
 * POST /intents/{intentSessionId}/prepare
 * ------------------------------------------------------------------ */

/** The inline `walletContext` of `components.schemas.PrepareRequest`. */
export interface WalletContext {
  connectorName?: string
  connectorId?: string
  /** Unmodified result of `wallet_getCapabilities`; `{}` is valid. */
  walletCapabilities?: Record<string, unknown>
}

/** `components.schemas.PrepareRequest` — an absent body is valid. */
export interface PrepareRequest {
  /** Must exactly match the partner-configured callback URL. */
  callbackUrl?: string
  walletContext?: WalletContext
}

/** `components.schemas.ChainCall` — one call of a `wallet_sendCalls` batch. */
export interface ChainCall {
  to: string
  data: string
  value: string
  gas?: string | null
  callId: string
  callIndex: number
  quoteIndex: number
}

/** `components.schemas.ChainTransaction` — one `eth_sendTransaction` payload. */
export interface ChainTransaction {
  to: string
  data: string
  value: string
  gas?: string | null
  callId: string
  chainId: number
  callIndex: number
  quoteIndex: number
}

/** `components.schemas.QuotePlan` — how calls map onto provider quotes. */
export interface QuotePlan {
  provider: string
  callCount: number
  callStart: number
  quoteIndex: number
  outputTargetId: string
  primaryCallIndex?: number | null
  sourceTokenCount?: number
  transactionCount: number
}

/** `components.schemas.SourceTokenPreview`. */
export interface SourceTokenPreview {
  chain: string
  amount: string
  symbol: string
  address: string
  logoUrl?: string
  usdValue?: string | null
  rawAmount: string
  networkLogo?: string
}

/** `components.schemas.PerLegPreview` — display data for one execution leg. */
export interface PerLegPreview {
  legIndex: number
  provider: string
  outputSymbol: string
  sourceTokens: SourceTokenPreview[]
  sourceChainId: number
  outputTargetId: string
  expectedOutputUsd?: string | null
  expectedOutputAmount: string | null
  expectedOutputFormatted: string | null
}

/** `components.schemas.ChainAction` — execute exactly as returned. */
export interface ChainAction {
  chainId: number
  provider: string
  submitMethod: SubmitMethod
  atomicRequired: boolean
  /** Present for `wallet_sendCalls`; `null` otherwise. */
  calls: ChainCall[] | null
  /** Present for `sendTransaction`; `null` otherwise. */
  transactions: ChainTransaction[] | null
  transactionCount: number
  quoteCount: number
  quotePlans: QuotePlan[]
  perLegPreview: PerLegPreview[]
}

/**
 * EIP-712 domain of the execution authorization. The runtime currently sends
 * `{ name, version }` only; the contract types it as an open object, so read
 * any other field defensively.
 */
export interface WalletAuthorizationDomain {
  name?: string
  version?: string
  chainId?: number
  verifyingContract?: string
  [key: string]: unknown
}

/** The typed-data message the executing wallet signs. All values are strings. */
export interface WalletAuthorizationMessage {
  partnerId: string
  intentSessionId: string
  attemptId: string
  wallet: string
  recipient: string
  executionCommitment: string
  nonce: string
  expiresAt: string
  [key: string]: unknown
}

/**
 * The inline `walletAuthorization` of `components.schemas.PrepareResponse`:
 * EIP-712 typed data the executing wallet must sign. The signature is reported
 * with execution evidence and gates claim promotion.
 */
export interface WalletAuthorization {
  domain: WalletAuthorizationDomain
  types: Record<string, Array<{ name: string; type: string }>>
  primaryType: 'SweepExecutionAuthorization'
  message: WalletAuthorizationMessage
}

/** `components.schemas.PrepareResponse`. */
export interface PrepareResponse {
  apiVersion: ApiVersion
  attemptId: string
  intentSessionId: string
  /**
   * `prepared` on the first successful call. A replay of the same
   * Idempotency-Key returns the attempt's current status, so it may be
   * `wallet_submitted`, `provider_pending`, `settled`, `failed` or `expired`.
   * Check it before executing `chainActions`.
   */
  status: AttemptStatus
  /**
   * Signable window: until this instant it still makes sense for the user to
   * start signing. Gate the Execute button on it.
   */
  expiresAt: string
  /**
   * Reportable window: until this instant an execution the wallet already
   * broadcast may still be reported to POST /submitted. Typically ~15 minutes.
   */
  evidenceDeadlineAt?: string
  chainActions: ChainAction[]
  preparedDigest?: string
  walletAuthorization?: WalletAuthorization | null
}

/* ------------------------------------------------------------------ *
 * POST /attempts/{attemptId}/submitted
 * ------------------------------------------------------------------ */

/**
 * Per-quote evidence inside a chain result. The contract types the array items
 * as free-form objects; this is the shape the runtime validates.
 */
export interface ChainQuoteResult {
  /** Must be in bounds for the prepared chain action's `quoteCount`. */
  quoteIndex: number
  sourceTxHash?: string | null
  /** Each a 32-byte 0x-prefixed hex value. */
  txHashes?: string[]
}

/** One entry of `components.schemas.SubmittedRequest.chainResults`. */
export interface ChainResult {
  chainId: number
  /** Non-empty string, max 255 chars. */
  bundleId?: string | null
  /** Up to 64 entries; each a 32-byte 0x-prefixed hex value. */
  txHashes?: string[]
  quoteResults?: ChainQuoteResult[]
}

/**
 * The executing wallet's EIP-712 signature over the prepare response's
 * `walletAuthorization` typed data. Use erc1271 for deployed contract
 * wallets and supply per-chain signatures when their signing domains differ.
 */
export interface WalletAuthorizationEvidence {
  scheme?: 'ecdsa' | 'erc1271'
  signaturesByChain?: Record<string, string>
  /** 65 bytes for ECDSA, or up to 8192 bytes for ERC-1271. */
  signature: string
}

/**
 * `components.schemas.SubmittedRequest`. Reporting is additive: evidence may
 * be submitted without a signature and the signature may arrive in a later
 * submission, but Sweep will not promote the attempt to settlement until it
 * has one.
 */
export interface SubmittedRequest {
  submittedAt?: number | null
  walletAuthorization?: WalletAuthorizationEvidence | null
  /** 1–16 entries, one per source chain. */
  chainResults: ChainResult[]
}

/* ------------------------------------------------------------------ *
 * GET /attempts/{attemptId}/status
 * ------------------------------------------------------------------ */

/**
 * One entry of `settledOutputs[]`. The contract leaves the item schema open;
 * this is the shape the runtime emits and the documentation describes.
 */
export interface SettledOutput {
  chainId: number
  symbol: string
  /** Decimal token string, not raw units; may be padded past the decimals. */
  amount: string
  amountBasis: AmountBasis
  /** Best known destination transaction hash. */
  txHash: string | null
}

/**
 * One entry of `latestProviderTracking[]`. The contract leaves the item schema
 * open; this is the shape the runtime emits.
 */
export interface ProviderTrackingEntry {
  logicalKey: string
  provider: string
  /** Sanitized, provider-specific tracking fields. */
  trackingContext: Record<string, unknown>
}

/** `components.schemas.StatusLeg` — per-leg settlement detail. */
export interface StatusLeg {
  legIndex: number
  outputTargetId: string
  provider: string
  sourceChainId: number
  sourceTokens: SourceTokenPreview[]
  outputSymbol: string
  expectedOutputAmount?: string | null
  expectedOutputFormatted?: string | null
  expectedOutputUsd?: string | null
  status: string
  txHash: string | null
  sourceChainTxHash?: string | null
  destinationChainTxHash?: string | null
  settledAmount?: string | null
  settledAmountBasis?: string | null
  trackingContext?: Record<string, unknown> | null
  errorCode?: string | null
  errorMessage?: string | null
}

/** `components.schemas.PerChainStatus`. */
export interface PerChainStatus {
  chainId: number
  provider: string
  submitMethod: SubmitMethod
  atomicRequired: boolean
  status: string
  txHashes: string[]
  reportedTxHashes?: string[]
  verifiedSourceTxHashes?: string[]
  bundleId: string | null
  legs: StatusLeg[]
}

/** `components.schemas.StatusResponse`. */
export interface StatusResponse {
  apiVersion: ApiVersion
  attemptId: string
  intentSessionId: string
  partnerId: string
  walletAddress: string
  recipient: string
  status: AttemptStatus
  expiresAt: string | null
  /**
   * Reportable deadline. `status` may still be `prepared` while `expiresAt`
   * is in the past: signing is over, reporting is not. Derive reportability
   * from this field, never from `expiresAt`.
   */
  evidenceDeadlineAt?: string | null
  submittedAt: number | null
  perChainStatus: PerChainStatus[]
  settledOutputs: SettledOutput[]
  latestProviderTracking: ProviderTrackingEntry[]
}

/* ------------------------------------------------------------------ *
 * Ping, errors, webhooks
 * ------------------------------------------------------------------ */

/** `components.schemas.PingResponse`. */
export interface PingResponse {
  apiVersion: ApiVersion
  ok: true
  partnerId: string
}

/** `components.schemas.ErrorResponse`. */
export interface SweepErrorBody {
  apiVersion: ApiVersion
  error: string
  code?: string
  message?: string
  path?: string
}

/** `components.schemas.WebhookPayload`. */
export interface WebhookPayload {
  eventId: string
  event: WebhookEvent
  occurredAt: string
  attemptId: string
  intentSessionId: string
  partnerId: string
  /** Aggregate lifecycle status at delivery time. */
  status: string
  currentStatus: AttemptStatus
  walletAddress: string
  recipient: string
  submittedAt: number | null
  perChainStatus: PerChainStatus[]
  settledOutputs: SettledOutput[]
}

export interface WidgetQuoteToken {
  chainId: number
  address: string
  decimals: number
}

/** Public quote inputs. Amounts are exact positive integers in token base units. */
export interface WidgetQuoteContext {
  widgetId: string
  origin: string
  walletAddress: string
  sessionId: string
  requestId: string
  target: WidgetQuoteToken
  sources: Array<WidgetQuoteToken & { amount: string }>
}

export interface WidgetQuoteAuthorization {
  /** Opaque partner reference, visible to the browser. Do not include personal data. */
  depositId: string
  feeBps: number
  /** Unix epoch milliseconds. */
  expiresAt: number
  signature: string
}
