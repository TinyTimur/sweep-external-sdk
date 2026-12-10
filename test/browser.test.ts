import { describe, expect, it, vi } from 'vitest'
import { ensureChain, executeChainAction, readWalletBatchEvidence, readWalletCapabilities, waitForReceipt } from '../src/browser/index.js'
import type { ChainAction } from '../src/browser/index.js'

const wallet = '0x' + '1'.repeat(40)
const hash = '0x' + '1'.repeat(64)
const call = { to: wallet, data: '0x1234', value: '17' }
const action = { chainId: 1, submitMethod: 'wallet_sendCalls', atomicRequired: true, calls: [call, call] } as ChainAction

describe('wallet execution', () => {
  it('uses the requested chains and falls back conservatively for unavailable capabilities', async () => {
    const request = vi.fn().mockResolvedValueOnce({ '0x0': { atomic: { status: 'ready' } } }).mockResolvedValueOnce([]).mockRejectedValueOnce(Error())
    expect(await readWalletCapabilities({ request }, wallet, [1, 8453])).toHaveProperty('0x0')
    expect(request).toHaveBeenCalledWith({ method: 'wallet_getCapabilities', params: [wallet, ['0x1', '0x2105']] })
    expect(await readWalletCapabilities({ request }, wallet)).toEqual({})
    expect(await readWalletCapabilities({ request }, wallet)).toEqual({})
  })
  it.each([4001, 5760, -32601, -32000])('never repeats a wallet send on error %i', async (code) => {
    const error = Object.assign(new Error('wallet error'), { code })
    const request = vi.fn().mockRejectedValue(error)
    await expect(executeChainAction({ request }, wallet, action, { waitForReceipt: vi.fn(), batchId: 'original' })).rejects.toBe(error)
    expect(request.mock.calls).toEqual([[{ method: 'wallet_sendCalls', params: [{ version: '2.0.0', chainId: '0x1', from: wallet,
      id: 'original', atomicRequired: true, calls: [call, call].map((c) => ({ ...c, value: '0x11' })) }] }]])
  })
  it('switches after adding a chain when the wallet did not switch itself', async () => {
    let active = '0x1', added = false
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return active
      if (method === 'wallet_addEthereumChain') { added = true; return null }
      if (!added) throw Object.assign(Error(), { code: 4902 })
      active = '0x2105'; return null
    })
    await ensureChain({ request }, 8453, { 8453: { name: 'Base', rpcUrls: ['https://example.test'], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 } } })
    expect(active).toBe('0x2105')
  })
  it('accepts only receipts belonging to the requested batch and chain', async () => {
    const result = { id: 'batch', status: 200, chainId: '0x01', receipts: [{ transactionHash: hash }] }
    const request = vi.fn().mockResolvedValueOnce(result).mockResolvedValueOnce({ ...result, id: 'other' })
      .mockResolvedValueOnce({ ...result, chainId: '0x2' }).mockResolvedValueOnce({ ...result, receipts: [{}] })
    expect((await readWalletBatchEvidence({ request }, 1, 'batch')).txHashes).toEqual([hash])
    for (let i = 0; i < 3; i++) await expect(readWalletBatchEvidence({ request }, 1, 'batch')).rejects.toThrow()
  })
  it('requires a successful receipt before a dependent transaction', async () => {
    for (const receipt of [{ status: '0x0' }, {}]) await expect(waitForReceipt(async () => receipt, 1, hash)).rejects.toThrow()
  })
})
