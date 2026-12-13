import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const wallet = '0x' + 'Ab'.repeat(20)
const token = '0x' + 'cc'.repeat(20)
const target = { chainId: 8453, address: '0x' + 'dd'.repeat(20), decimals: 6, symbol: 'USDC', chainName: 'Base' }
const hashes = ['1', '2', '3'].map((n) => '0x' + n.repeat(64))
const selection = { chainId: 1, address: token, decimals: 18, symbol: 'TEST', chainName: 'Ethereum',
  usdValue: 25.5, displayAmount: '21.709487132565774001', rawAmount: '21709487132565774001', logoUrl: null }
const second = { ...selection, address: '0x' + 'ee'.repeat(19) + '01', symbol: 'NEXT', rawAmount: '1000', displayAmount: '0.000000000000001' }
const future = () => new Date(Date.now() + 120_000).toISOString()
const executablePath = [process.env.SWEEP_BROWSER_PATH, chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p))
if (!executablePath) throw new Error('Set SWEEP_BROWSER_PATH to a Chromium or Chrome executable.')
const server = await createServer({ root: fileURLToPath(new URL('../examples/widget/', import.meta.url)),
  plugins: [{ name: 'test-widget-events', enforce: 'pre', transform(source, id) {
    if (id.endsWith('/widget/main.tsx')) return source.replaceAll('<SweepWidget ', '<SweepWidget {...window.testEvents} ')
  } }],
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
await server.listen()
let browser
try {
  browser = await chromium.launch({ executablePath, headless: true })
  for (const mode of ['modal', 'modal-limit', 'closed-funds', 'signed', 'signed-zero', 'signed-no-callback', 'signed-mismatch', 'atomic', 'lost-batch', 'sequential', 'safe', 'decline', 'switch-account', 'unsupported', 'remaining', 'approval-expired', 'offchain-failure', 'report-outage',
    'wrong-domain', 'wrong-plan', 'extra-field', 'expired-auth', 'settled-only', 'callbacks', 'archive', 'two-tabs',
    'bad-proof', 'bad-status', 'failed', 'funds-account-change', 'deposit-example',
    'delayed-funds', 'expired-funds']) {
    const context = await browser.newContext({ viewport: { width: 375, height: 800 } })
    try { await exercise(context, mode); console.log('Passed ' + mode) } finally { await context.close() }
  }
} finally { await browser?.close(); await server.close() }

async function exercise(context, mode) {
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  const reports = [], requests = [], errors = [], walletCalls = []
  let canPoll = mode !== 'lost-batch'
  page.on('pageerror', (e) => errors.push(e.message))
  const events = []
  const observing = ['closed-funds', 'settled-only', 'callbacks', 'archive', 'two-tabs', 'bad-proof', 'bad-status', 'failed', 'funds-account-change', 'delayed-funds', 'expired-funds'].includes(mode)
  let confirmed = !['closed-funds', 'archive', 'two-tabs', 'delayed-funds'].includes(mode)
  let invalid = 'amount'
  await context.exposeFunction('observe', (name, payload) => events.push({ name, payload }))
  await context.exposeFunction('walletCall', (method, params) => { walletCalls.push({ method, params }) })
  await context.exposeFunction('pollEnabled', () => canPoll)
  await context.addInitScript(({ wallet, hashes, mode, observing }) => {
    if (observing) window.testEvents = {
      onStatus(status) {
        void window.observe('status', status.status)
        status.status = 'failed'
        status.settledOutputs.length = 0
        throw new Error('test host failure')
      },
      async onSettled(status) {
        await window.observe('settled', status)
        status.settledOutputs.length = 0
        throw new Error('test host rejection')
      },
      ...(mode === 'settled-only' ? {} : { onFundsReceived(funds) {
        void window.observe('funds', funds)
        funds.amount = '0'
        throw new Error('test deposit failure')
      } }),
    }
    if (mode === 'delayed-funds') delete window.testEvents.onSettled
    const accounts = () => localStorage.getItem('connected') ? [wallet] : []
    let direct = 0, chainId = '0x1'
    const now = Date.now.bind(Date)
    window.ethereum = { async request({ method, params = [] }) {
      await window.walletCall(method, params)
      switch (method) {
        case 'eth_accounts': return accounts()
        case 'eth_requestAccounts': localStorage.setItem('connected', '1'); return [wallet]
        case 'eth_chainId': return chainId
        case 'wallet_switchEthereumChain': chainId = params[0].chainId; return null
        case 'wallet_getCapabilities': return ['atomic', 'lost-batch', 'decline', 'unsupported', 'offchain-failure'].includes(mode) ? { '0x0': { atomic: { status: 'supported' } } } : {}
        case 'eth_signTypedData_v4': return '0x' + 'ab'.repeat(mode === 'safe' ? 100 : 65)
        case 'eth_getBalance': return '0xffffffffffffffff'
        case 'eth_gasPrice': return '0x1'
        case 'eth_estimateGas': return '0x10000'
        case 'wallet_sendCalls':
          localStorage.setItem('batch', params[0].id)
          if (mode === 'lost-batch') throw new Error('Wallet transport disconnected after submission')
          if (mode === 'decline' || mode === 'unsupported') throw Object.assign(new Error('Wallet declined batch'), { code: mode === 'decline' ? 4001 : 5760 })
          return { id: params[0].id }
        case 'wallet_getCallsStatus':
          if (!await window.pollEnabled()) throw new Error('Wallet offline')
          if (mode === 'offchain-failure') return { id: params[0], chainId, status: 400, receipts: [] }
          return { id: localStorage.getItem('batch'), chainId, status: 200, atomic: true, receipts: [{ transactionHash: hashes[0] }] }
        case 'eth_sendTransaction': {
          if (params[0].from !== wallet || params[0].chainId !== chainId) throw new Error('Incorrect sender or chain')
          const hash = mode === 'safe' ? hashes[2] : hashes[direct++]
          if (mode === 'switch-account') localStorage.removeItem('connected')
          return hash
        }
        case 'eth_getTransactionReceipt':
          if (['remaining','approval-expired'].includes(mode) && direct === 1) Date.now = () => now() + 31_000
          return { status: '0x1', transactionHash: params[0], transactionIndex: '0x1', blockHash: hashes[2], blockNumber: '0x10' }
        case 'eth_getBlockByNumber': return { hash: hashes[2], transactions: [hashes[1], hashes[0]] }
        default: throw new Error('Unexpected method ' + method)
      }
    } }
  }, { wallet, hashes, mode, observing })
  let sequence = 0, expectedCount = 0, activeSources = [], outages = 0
  const withRemainder = ['remaining','approval-expired'].includes(mode)
  const signed = mode.startsWith('signed')
  const feeBps = mode === 'signed-zero' ? 0 : 5
  const approvals = []
  const approval = { depositId: 'test-deposit', feeBps, expiresAt: Date.now() + 90_000, signature: 'a'.repeat(64) }
  await context.route('**/api/widget-authorization', async route => {
    approvals.push(route.request().postDataJSON())
    await route.fulfill({ json: approval })
  })
  const displayed = mode === 'modal' ? [selection, second, { ...selection, chainId: 42161, chainName: 'Arbitrum' }]
    : mode === 'modal-limit' ? Array.from({ length: 51 }, (_, n) => ({ ...selection, address: '0x' + (n+1).toString(16).padStart(40, '0') }))
    : mode === 'remaining' ? [selection, second] : [selection]
  await context.route('**/api/widget/v1/**', async (route) => {
    const req = route.request(), op = new URL(req.url()).pathname.split('/').pop()
    const body = req.postDataJSON()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    requests.push({ op, body, key: req.headers()['idempotency-key'] })
    let json
    if (op === 'quote-context') json = {
      widgetId: 'partner-wallet', origin: new URL(server.resolvedUrls.local[0]).origin, sessionId: 'sid', requestId: 'rid',
      walletAddress: wallet.toLowerCase(), target, sources: [{ ...selection, amount: selection.rawAmount }], token: 'private',
    }
    if (op === 'sessions') json = { feeMode: signed ? 'signed' : 'free', walletAddress: wallet.toLowerCase(), token: 'session', tokenExpiresAt: future(), target }
    if (op === 'balances') json = { balances: displayed }
    if (op === 'quote') {
      sequence++
      activeSources = displayed.filter((s) => body.sources.some((input) => input.address === s.address && input.chainId === s.chainId))
      json = { feeBps: signed ? (mode === 'signed-mismatch' ? 3 : feeBps) : 0, intentSessionId: 'q' + sequence, token: 'quote', expiresAt: future(), quoteStatus: 'ready', failedSources: [],
        allocationPlan: { legs: [{ sourceAllocations: activeSources.map((s) => ({ ...s, allocatedAmount: s.displayAmount, allocatedRawAmount: s.rawAmount })) }] },
        selectedPlan: { isFullPlan: true, legs: [{ target: { ...target, targetToken: target }, provider: 'relay',
          summary: { expectedOutputAmount: '25.21', minimumOutputAmount: '25.10', totalFeeUsd: 0.1 } }] } }
    }
    if (op === 'prepare') {
      const atomic = Object.keys(body.walletContext.walletCapabilities).length > 0
      const calls = ['0xaabb','0xccdd'].map((data) => ({ to: token, data, value: '0', gas: '21000' }))
      if (mode === 'approval-expired' && sequence === 1) calls[0].data = '0x095ea7b3' + '0'.repeat(128)
      const transactions = mode === 'safe' || (withRemainder && sequence > 1) ? calls.slice(-1) : calls
      expectedCount = atomic ? 1 : transactions.length
      const expiresAt = withRemainder && sequence === 1 ? new Date(Date.now() + 30_000).toISOString() : future()
      json = { status: 'prepared', intentSessionId: 'q' + sequence, attemptId: 'a' + sequence, expiresAt, token: 'attempt-' + sequence,
        networks: [{ chainId: 1, contract: mode === 'safe', network: { name: 'Ethereum', rpcUrls: [], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 } } }],
        chainActions: [{ chainId: 1, submitMethod: atomic ? 'wallet_sendCalls' : 'sendTransaction', atomicRequired: atomic,
          quotePlans: activeSources.map((_, i) => ({ quoteIndex: i, callStart: i, callCount: activeSources.length > 1 ? 1 : transactions.length,
            primaryCallIndex: activeSources.length > 1 ? i : transactions.length - 1 })),
          perLegPreview: activeSources.map((s, i) => ({ legIndex: i, sourceTokens: [s] })),
          transactionCount: transactions.length, calls: atomic ? calls : null, transactions: atomic ? null : transactions }],
        walletAuthorization: { domain: { name: 'Sweep External Intent', version: '1' }, types: {}, primaryType: 'SweepExecutionAuthorization',
          message: { wallet: wallet.toLowerCase(), recipient: wallet.toLowerCase(), attemptId: 'a' + sequence, intentSessionId: 'q' + sequence } } }
    }
    if (op === 'prepare') {
      const fieldNames = ['partnerId','intentSessionId','attemptId','wallet','recipient','executionCommitment','nonce','expiresAt']
      const fieldTypes = ['string','string','string','address','string','bytes32','bytes32','uint256']
      const action = json.chainActions[0], batch = action.submitMethod === 'wallet_sendCalls'
      const tuples = (batch ? action.calls : action.transactions).map(c => [c.to.toLowerCase(), c.data, '0', batch ? null : c.gas])
      json.preparedDigest = '1'.repeat(64)
      const commitment = JSON.stringify(['sweep-wallet-calls-v1',json.preparedDigest,[[1,action.submitMethod,action.atomicRequired,tuples]]])
      json.statusToken = 'status-' + sequence
      json.walletAuthorization.types = { SweepExecutionAuthorization: fieldNames.map((name,i) => ({name,type:fieldTypes[i]})) }
      Object.assign(json.walletAuthorization.message, { partnerId:'test', executionCommitment:'0x' + createHash('sha256').update(commitment).digest('hex'),
        nonce:'0x' + '2'.repeat(64), expiresAt:String(Math.floor(Date.now()/1000) + 3600) })
      if (mode === 'wrong-domain') json.walletAuthorization.domain.version = '2'
      if (mode === 'extra-field') json.walletAuthorization.message.unexpected = 'extra'
      if (mode === 'expired-auth') json.walletAuthorization.message.expiresAt = '1'
      if (mode === 'wrong-plan') action.transactions[0].value = '1'
    }
    if (op === 'authorize') json = { authorized: true, reportToken: 'report-' + sequence, reportTokenExpiresAt: future() }
    if (op === 'submitted') {
      if (mode === 'report-outage' && outages++ < 2) return route.fulfill({ status: 503, headers, json: { code: 'unavailable' } })
      reports.push(body); json = {}
    }
    const number = req.headers().authorization?.match(/status-(\d+)/)?.[1] ?? sequence
    const identity = { apiVersion: '1', attemptId: 'a' + number, intentSessionId: 'q' + number, partnerId: 'test',
      walletAddress: wallet.toLowerCase(), recipient: wallet.toLowerCase() }
    if (op === 'status') {
      const sent = reports.some((p) => p.chainResults[0].txHashes.length === expectedCount)
      const status = sent ? (mode === 'failed' ? 'failed' : 'settled') : 'prepared'
      json = { ...identity, status, perChainStatus: [{ chainId: 1, status }],
        settledOutputs: sent && status === 'settled' ? [{ amount: confirmed ? '25.210000000000000000' : '24.99',
          amountBasis: confirmed ? 'actual' : 'estimated', symbol: 'USDC', chainId: target.chainId, txHash: hashes[2] }] : [] }
      if (mode === 'bad-status') json.attemptId = 'foreign'
    }
    if (op === 'funds') {
      assert.equal(req.method(), 'GET')
      assert.equal(req.headers().authorization, 'Bearer status-' + number)
      assert.equal(body, null)
      if (mode === 'expired-funds') return route.fulfill({ status: 401, headers, json: { code: 'widget_access_invalid' } })
      json = confirmed ? { ...identity, status: 'confirmed', chainId: target.chainId, tokenAddress: target.address,
        symbol: target.symbol, decimals: target.decimals, amount: '25.21', amountRaw: '25210000',
        transactions: [{ txHash: hashes[2], blockHash: hashes[1], amountRaw: '25210000' }] } : { status: 'pending' }
      if (mode === 'bad-proof') {
        if (invalid === 'amount') json.amountRaw = '25210001'
        if (invalid === 'recipient') json.recipient = token
        if (invalid === 'hash') json.transactions[0].txHash = hashes[0]
        if (invalid === 'duplicate') json.transactions.push(json.transactions[0])
        if (invalid === 'token') json.tokenAddress = token
      }
      if (mode === 'funds-account-change') await page.evaluate(() => localStorage.removeItem('connected'))
    }
    await route.fulfill({ json, headers })
  })
  if (mode.startsWith('modal')) {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto(server.resolvedUrls.local[0] + (mode === 'modal' ? '?modal&dark' : '?modal&light'))
    const launch = page.getByRole('button', { name: 'Open Sweep' })
    const modal = page.getByRole('dialog')
    await launch.waitFor()
    assert.equal(requests.length, 0)
    await launch.click()
    await modal.getByRole('button', { name: 'Connect wallet' }).click()
    await modal.getByRole('checkbox').first().waitFor()
    assert.equal(await modal.locator('.sw-embed').getAttribute('data-theme'), mode === 'modal' ? 'dark' : 'light')
    assert.ok(await modal.evaluate(node => node.scrollWidth <= node.clientWidth && node.offsetHeight <= innerHeight))
    if (mode === 'modal-limit') {
      assert.ok(await modal.getByRole('button', { name: 'Select up to 50 tokens' }).isDisabled())
      assert.ok(await modal.getByRole('button', { name: '50 max per sweep' }).isDisabled())
      return
    }
    const search = modal.getByRole('textbox', { name: 'Search token or address' })
    await search.fill(second.address.toUpperCase())
    assert.equal(await modal.getByRole('checkbox').count(), 1)
    await modal.getByRole('button', { name: 'Select 1 token' }).click()
    await modal.getByRole('textbox', { name: /Amount of NEXT/ }).fill('0.0000000000000001')
    await modal.getByRole('button', { name: 'Clear search' }).click()
    await modal.getByRole('button', { name: 'Select network' }).click()
    await modal.getByRole('button', { name: /Ethereum/ }).click()
    assert.equal(await modal.getByRole('checkbox').count(), 2)
    await modal.getByRole('button', { name: 'Select all', exact: true }).click()
    assert.equal(await modal.getByRole('textbox', { name: /Amount of NEXT/ }).inputValue(), '0.0000000000000001')
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    assert.ok(await launch.evaluate(node => node === document.activeElement))
    await launch.click()
    await modal.getByRole('button', { name: 'Review sweep (2)' }).click()
    await modal.getByRole('button', { name: 'Confirm in wallet' }).waitFor()
    assert.deepEqual(requests.find(r => r.op === 'quote').body.sources.map(s => s.amount), ['max', '100'])
    await modal.getByRole('button', { name: 'Back to assets' }).click()
    await modal.getByRole('button', { name: 'Clear', exact: true }).click()
    await modal.getByRole('button', { name: 'Select all tokens' }).click()
    assert.equal(await modal.getByRole('checkbox', { checked: true }).count(), 3)
    await modal.getByRole('button', { name: 'Close Sweep' }).click()
    await modal.waitFor({ state: 'hidden' })
    assert.equal(requests.some(r => r.op === 'prepare'), false)
    assert.deepEqual(errors, [])
    return
  }
  await page.goto(server.resolvedUrls.local[0] + (mode === 'closed-funds' ? '?modal&dark' : mode === 'deposit-example' ? '?deposit' : signed && mode !== 'signed-no-callback' ? '?signed' : ''))
  if (mode === 'closed-funds') await page.getByRole('button', { name: 'Open Sweep' }).click()
  await page.getByRole('button', { name: 'Connect wallet' }).click()
  await page.getByRole('checkbox').first().waitFor()
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check()
  if (mode === 'sequential') await page.getByRole('textbox', { name: 'Amount of TEST on Ethereum' }).fill(selection.displayAmount)
  await page.getByRole('button', { name: 'Review sweep' }).click()
  if (signed) {
    if (mode === 'signed-no-callback') {
      await page.getByRole('alert').filter({ hasText: /requires fee approval/ }).waitFor()
      assert.equal(requests.some(r => r.op === 'quote'), false)
      return
    }
    if (mode === 'signed-mismatch') {
      await page.getByRole('alert').filter({ hasText: /partner fee changed/ }).waitFor()
      assert.equal(requests.some(r => r.op === 'prepare'), false)
      return
    }
    await page.getByRole('button', { name: 'Confirm in wallet' }).waitFor()
    assert.equal(approvals.length, 1)
    assert.deepEqual(approvals[0].sources, [{ chainId: 1, address: token, decimals: 18, amount: selection.rawAmount }])
    assert.equal('token' in approvals[0], false)
    const sent = requests.find(r => r.op === 'quote')
    assert.deepEqual(sent.body.authorization, approval)
    assert.equal(sent.key, 'rid')
    assert.equal(sent.body.sources[0].amount, selection.rawAmount)
    await page.getByText(feeBps / 100 + '%', { exact: true }).waitFor()
    return
  }
  await page.getByRole('button', { name: 'Confirm in wallet' }).waitFor()
  const quoted = requests.find((q) => q.op === 'quote')
  assert.equal(quoted.body.sources[0].amount, mode === 'sequential' ? selection.rawAmount : 'max')
  assert.ok(quoted.key)
  if (mode === 'atomic' && process.env.SWEEP_WIDGET_SCREENSHOT) {
    await page.locator('.sw-widget').screenshot({ path: process.env.SWEEP_WIDGET_SCREENSHOT })
  }
  await page.getByRole('button', { name: 'Confirm in wallet' }).click()
  const methods = () => walletCalls.map((c) => c.method)
  if (['wrong-domain', 'wrong-plan', 'extra-field', 'expired-auth'].includes(mode)) {
    await page.getByRole('alert').filter({ hasText: /authorization/i }).waitFor()
    assert.equal(methods().some(method => ['eth_signTypedData_v4','wallet_sendCalls','eth_sendTransaction'].includes(method)), false)
    assert.equal(requests.some(r => r.op === 'authorize'), false)
    return
  }
  if (withRemainder) {
    await page.getByRole('button', { name: 'Review remaining assets' }).click()
    await page.getByRole('heading', { name: 'Review sweep' }).waitFor()
    const last = requests.filter((r) => r.op === 'quote').at(-1)
    const asset = mode === 'remaining' ? second : selection
    assert.deepEqual(last.body.sources, [{ chainId: 1, address: asset.address, amount: asset.rawAmount }])
    assert.equal(methods().filter((m) => m === 'eth_sendTransaction').length, 1)
    await page.getByRole('button', { name: 'Confirm in wallet' }).click()
  }
  if (mode === 'offchain-failure') {
    await page.getByText('Your wallet confirmed that this batch was not sent.').waitFor()
    await page.getByRole('button', { name: 'Return to assets' }).click()
    await page.getByRole('checkbox').waitFor()
    assert.equal(methods().filter((m) => m === 'wallet_sendCalls').length, 1)
    return
  }
  if (mode === 'decline' || mode === 'unsupported') {
    await page.getByRole('alert').filter({ hasText: 'Wallet declined batch' }).waitFor()
    assert.equal(methods().filter((m) => m === 'wallet_sendCalls').length, 1)
    assert.equal(methods().includes('eth_sendTransaction'), false)
    if (mode === 'decline') { assert.equal(reports.length, 0); return }
    await page.getByRole('button', { name: 'Get a new quote for separate transactions' }).click()
    await page.getByRole('button', { name: 'Confirm in wallet' }).click()
  }
  if (mode === 'lost-batch') {
    await page.getByRole('heading', { name: 'Track your sweep' }).waitFor()
    canPoll = true
    await page.reload()
  }
  if (mode === 'switch-account') {
    await page.getByText('The connected account changed.', { exact: false }).first().waitFor()
    assert.equal(methods().filter((m) => m === 'eth_sendTransaction').length, 1)
    assert.deepEqual(reports.at(-1).chainResults[0].txHashes, [hashes[0]])
    return
  }
  if (mode === 'bad-status' || mode === 'failed') {
    await page.getByText(mode === 'failed' ? 'Execution failed' : /status does not match/).first().waitFor()
    assert.equal(events.some(e => e.name !== 'status'), false)
    assert.equal(requests.some(r => r.op === 'funds'), false)
    return
  }
  await page.getByRole('heading', { name: 'Assets consolidated' }).waitFor()
  const waitUntil = async check => {
    for (let i = 0; i < 100; i++) {
      if (check()) return
      await page.waitForTimeout(30)
    }
    assert.fail('Timed out waiting for widget event in ' + mode + ': ' + JSON.stringify(events.map(e => e.name)))
  }
  const deliveries = () => events.filter(e => e.name === 'funds')
  const settlements = () => events.filter(e => e.name === 'settled')
  const polls = () => requests.filter(r => r.op === 'funds').length
  if (mode === 'closed-funds') {
    await waitUntil(() => polls() === 1)
    await page.mouse.click(2, 2)
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    confirmed = true
    for (let i = 0; i < 100 && !deliveries().length; i++) await page.waitForTimeout(100)
    assert.equal(deliveries().length, 1)
    await page.getByRole('button', { name: 'Open Sweep' }).click()
    await page.getByText('Received · 25.21 USDC', { exact: true }).waitFor()
    assert.equal(settlements().length, 1)
    assert.equal(deliveries().length, 1)
    assert.equal(methods().filter(m => m === 'eth_sendTransaction').length, 2)
    assert.deepEqual(errors, [])
    return
  }
  if (mode === 'delayed-funds') {
    await waitUntil(() => polls() === 1)
    await page.getByText('Estimated delivery · 24.99 USDC').waitFor()
    assert.equal(deliveries().length, 0)
    confirmed = true
    await page.getByText('Received · 25.21 USDC', { exact: true }).waitFor()
    await waitUntil(() => deliveries().length === 1)
    assert.equal(deliveries()[0].payload.amountRaw, '25210000')
    assert.equal(polls(), 2)
    assert.equal(settlements().length, 0)
    assert.equal(methods().filter(m => m === 'eth_sendTransaction').length, 2)
    assert.deepEqual(errors, [])
    return
  }
  if (mode === 'expired-funds') {
    await page.getByText(/Receipt tracking expired/).waitFor()
    assert.equal(settlements().length, 1)
    assert.equal(deliveries().length, 0)
    assert.equal(polls(), 1)
    await page.getByRole('button', { name: 'Return to assets' }).click()
    await page.getByRole('checkbox').first().waitFor()
    assert.equal(await page.getByText('Earlier sweeps').count(), 0)
    return
  }
  if (mode === 'deposit-example') {
    await page.getByText('Ready to review a separate deposit of 25.21 USDC on chain 8453.').waitFor()
    assert.equal(polls(), 1)
    assert.equal(methods().filter(m => m === 'eth_sendTransaction').length, 2)
    assert.deepEqual(errors, [])
    return
  }
  if (observing) {
    await waitUntil(() => settlements().length === 1)
    assert.equal(settlements()[0].payload.status, 'settled')
    assert.equal(settlements()[0].payload.settledOutputs[0].amountBasis, confirmed ? 'actual' : 'estimated')
    if (mode === 'settled-only') {
      await page.reload()
      await page.getByText(/Received ·/).waitFor()
      assert.equal(settlements().length, 1)
      assert.equal(polls(), 0)
      return
    }
    await waitUntil(() => polls() > 0)
    if (mode === 'funds-account-change') {
      await page.waitForTimeout(150)
      assert.equal(deliveries().length, 0)
      return
    }
    if (mode === 'bad-proof') {
      for (invalid of ['recipient', 'hash', 'duplicate', 'token', 'valid']) {
        const previous = polls()
        assert.equal(deliveries().length, 0)
        await page.reload()
        await waitUntil(() => polls() > previous)
        await page.waitForTimeout(80)
      }
    }
    if (mode === 'archive') {
      await page.getByRole('button', { name: 'Return to assets' }).click()
      await page.getByText('Verifying receipt', { exact: true }).waitFor()
      assert.equal(deliveries().length, 0)
      confirmed = true
      await page.reload()
      await page.getByText('Funds received', { exact: true }).waitFor()
    }
    if (mode === 'two-tabs') {
      const secondPage = await context.newPage()
      confirmed = true
      await Promise.all([page.reload(), secondPage.goto(server.resolvedUrls.local[0])])
      await Promise.all([page, secondPage].map(tab => tab.getByRole('heading', { name: 'Assets consolidated' }).waitFor()))
      await waitUntil(() => deliveries().length === 1)
      for (const tab of [page, secondPage]) {
        await tab.getByText('Received · 25.21 USDC', { exact: true }).waitFor({ timeout: 5000 })
        assert.equal(await tab.getByText(/Verifying the exact amount/).count(), 0)
      }
      await secondPage.close()
    }
    await waitUntil(() => deliveries().length === 1)
    const result = deliveries()[0].payload
    assert.equal(result.amountRaw, '25210000')
    assert.equal(result.amount, '25.21')
    assert.equal(result.recipient, wallet.toLowerCase())
    assert.equal(result.tokenAddress, target.address)
    assert.deepEqual(result.transactions, [{ txHash: hashes[2], blockHash: hashes[1], amountRaw: result.amountRaw }])
    assert.equal(events.filter(e => e.name !== 'status').map(e => e.name).join(','), 'settled,funds')
    const before = polls()
    await page.reload()
    await page.getByText(mode === 'archive' ? 'Earlier sweeps' : /Received · 25.21/).first().waitFor()
    await page.waitForTimeout(100)
    assert.equal(polls(), before)
    assert.equal(deliveries().length, 1)
    assert.equal(settlements().length, 1)
    assert.equal(methods().filter(m => m === 'eth_signTypedData_v4').length, 1)
    assert.equal(methods().filter(m => m === 'eth_sendTransaction').length, 2)
    assert.equal(reports.length, 2)
    assert.deepEqual(errors, [])
    return
  }
  assert.equal(polls(), 0)
  if (mode === 'report-outage') {
    const submitted = requests.filter((r) => r.op === 'submitted')
    assert.equal(submitted[0].key, submitted[1].key); assert.equal(submitted[1].key, submitted[2].key)
  }
  assert.deepEqual(errors, [])
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (mode === 'atomic' || mode === 'lost-batch') {
    const batches = walletCalls.filter((c) => c.method === 'wallet_sendCalls')
    assert.equal(batches.length, 1); assert.equal(batches[0].params[0].atomicRequired, true)
    assert.deepEqual(batches[0].params[0].calls.map((c) => c.data), ['0xaabb','0xccdd'])
    assert.ok(methods().includes('wallet_getCallsStatus'))
  } else if (mode === 'safe') {
    assert.equal(requests.find((r) => r.op === 'authorize').body.walletAuthorization.scheme, 'erc1271')
    assert.deepEqual(reports.at(-1).chainResults[0].txHashes, [hashes[0]])
  } else {
    const sends = methods().map((m,i) => m === 'eth_sendTransaction' ? i : -1).filter((n) => n >= 0)
    assert.equal(sends.length, 2)
    assert.ok(methods().slice(sends[0]+1,sends[1]).includes('eth_getTransactionReceipt'))
  }
  await page.getByRole('button', { name: 'Return to assets' }).click()
  await page.getByRole('checkbox').first().waitFor()
}
