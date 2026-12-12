import React from 'react'
import { createRoot } from 'react-dom/client'
import { SweepWidget, type SweepFundsReceived } from 'sweep-widget'
import 'sweep-widget/styles.css'

// Supply a connected EIP-1193 provider here when using the host app's wallet connector.
const widgetId = import.meta.env.VITE_SWEEP_WIDGET_ID || 'partner-wallet'
const apiUrl = import.meta.env.VITE_SWEEP_API_URL || 'https://app.trysweep.finance'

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

createRoot(document.getElementById('root')!).render(
  new URLSearchParams(location.search).has('deposit')
    ? <DepositExample />
    : <SweepWidget widgetId={widgetId} apiUrl={apiUrl} />
)
