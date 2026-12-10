import React from 'react'
import { createRoot } from 'react-dom/client'
import { SweepWidget } from 'sweep-widget'
import 'sweep-widget/styles.css'

// Supply a connected EIP-1193 provider here when using the host app's wallet connector.
const widgetId = import.meta.env.VITE_SWEEP_WIDGET_ID || 'partner-wallet'
const apiUrl = import.meta.env.VITE_SWEEP_API_URL || 'https://app.trysweep.finance'

createRoot(document.getElementById('root')!).render(<SweepWidget widgetId={widgetId} apiUrl={apiUrl} />)
