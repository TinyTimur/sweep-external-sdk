import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon, short } from './visuals.js'

type Presentation = {
  /** Follow the device theme by default. */
  theme?: 'light' | 'dark' | 'auto'
} & (
  | { open?: never; onClose?: never }
  | { open: boolean; onClose: () => void }
)

export type { Presentation }
const Close = createContext<(() => void) | undefined>(undefined)

// Leave the flow mounted after the first open so closing the dialog cannot interrupt tracking.
export function Frame({ presentation, children }: { presentation: Presentation; children: ReactNode }) {
  const { open, onClose, theme = 'auto' } = presentation
  const dialog = useRef<HTMLDialogElement>(null)
  const [started, setStarted] = useState(false)
  const outside = useRef(false)
  useEffect(() => {
    const node = dialog.current
    if (!node || !open) return
    setStarted(true)
    node.showModal()
    node.querySelector<HTMLElement>('.sw-heading')?.focus({ preventScroll: true })
    return () => node.close()
  }, [open])

  const content = <div className="sw-embed" data-theme={theme}>{children}</div>
  if (open === undefined) return content
  function dismiss() {
    if (!dialog.current?.querySelector('[data-sw-confirming]')) onClose?.()
  }
  return <dialog ref={dialog} className="sw-dialog" aria-label="Sweep" data-theme={theme}
    onCancel={(event) => { event.preventDefault(); dismiss() }}
    onPointerDown={(event) => { outside.current = event.target === event.currentTarget }}
    onClick={(event) => { if (outside.current && event.target === event.currentTarget) dismiss() }}>
    <Close.Provider value={dismiss}>{(open || started) && content}</Close.Provider>
  </dialog>
}

function Account({ address }: { address: string }) {
  const [result, setResult] = useState('')
  useEffect(() => {
    if (!result) return
    const reset = setTimeout(() => setResult(''), 1800)
    return () => clearTimeout(reset)
  }, [result])
  async function copy() {
    try { await navigator.clipboard.writeText(address); setResult('Copied') }
    catch { setResult('Copy failed') }
  }
  return <button type="button" className="sw-account" title={address} aria-label={'Copy wallet address ' + address}
    onClick={() => void copy()}>
    <span className="sw-online" />
    <span aria-live="polite">{result || short(address)}</span>
    <Icon name={result === 'Copied' ? 'check' : 'copy'} size={13} />
  </button>
}

export function Header({ title, account, back, confirming = false }: {
  title: string; account?: string; back?: () => void; confirming?: boolean
}) {
  const close = useContext(Close)
  return <div className="sw-header" data-sw-confirming={confirming || undefined}>
    {back ? <button className="sw-icon-btn" type="button" aria-label="Back to assets" disabled={confirming} onClick={back}>
      <Icon name="back" size={21} />
    </button> : <span className="sw-mark" title="Sweep" />}
    <div className="sw-heading" tabIndex={-1}>
      <h2>{title}</h2>
      {account && <Account address={account} />}
    </div>
    {close && <button className="sw-icon-btn sw-close" type="button" disabled={confirming} aria-label="Close Sweep" onClick={close}>
      <Icon name="close" size={20} />
    </button>}
  </div>
}
