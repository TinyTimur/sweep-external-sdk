import React from 'react'
import { createRoot } from 'react-dom/client'
import { SweepWidget, type SweepFundsReceived, type WidgetQuoteContext, type WidgetQuoteAuthorization } from 'sweep-widget'
import 'sweep-widget/styles.css'

// Supply a connected EIP-1193 provider here when using the host app's wallet connector.
const widgetId = import.meta.env.VITE_SWEEP_WIDGET_ID || 'partner-wallet'
const apiUrl = import.meta.env.VITE_SWEEP_API_URL || 'https://app.trysweep.finance'

// Use this callback only for a widget with "Signed by partner server" enabled.
// The host application supplies an authenticated, same-origin endpoint.
async function getQuoteAuthorization(context: WidgetQuoteContext): Promise<WidgetQuoteAuthorization> {
  const response = await fetch('/api/widget-authorization', {
    method: 'POST', credentials: 'same-origin', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(context),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error('The partner could not approve this deposit.')
  return response.json()
}

// Open ?deposit to see the optional partner handoff. No deposit is sent by this example.
function DepositExample() {
  const [message, setMessage] = React.useState('')
  function reviewDeposit(funds: SweepFundsReceived) {
    // In the host app, deduplicate by attemptId, verify the connected wallet,
    // target chain, token and available balance, then ask for separate approval.
    // Use BigInt(funds.amountRaw) for the contract argument.
    setMessage(`Ready to review a separate deposit of ${funds.amount} ${funds.symbol} on chain ${funds.chainId}.`)
  }
  return <div>
    <SweepWidget widgetId={widgetId} apiUrl={apiUrl}
      onSettled={() => setMessage('Sweep completed. Waiting for the exact amount.')}
      onFundsReceived={reviewDeposit}
    />
    <p role="status">{message}</p>
  </div>
}

// The host owns the trigger. Keep the widget mounted to continue tracking when closed.
function ModalExample() {
  const [open, setOpen] = React.useState(false)
  const theme = query.has('dark') ? 'dark' : query.has('light') ? 'light' : 'auto'
  return <>
    <button className="launch" type="button" onClick={() => setOpen(true)}>Open Sweep</button>
    <SweepWidget widgetId={widgetId} apiUrl={apiUrl} theme={theme} open={open} onClose={() => setOpen(false)}
      {...(query.has('signed') && { getQuoteAuthorization })} />
  </>
}

const query = new URLSearchParams(location.search)
createRoot(document.getElementById('root')!).render(
  query.has('modal') ? <ModalExample /> : query.has('signed')
    ? <SweepWidget widgetId={widgetId} apiUrl={apiUrl} getQuoteAuthorization={getQuoteAuthorization} />
    : query.has('deposit')
    ? <DepositExample />
    : <SweepWidget widgetId={widgetId} apiUrl={apiUrl} />
)
