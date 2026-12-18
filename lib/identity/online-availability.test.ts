import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { onlineIdentityProvider } from '@/lib/identity/online-availability'

const NAMES = [
  'DIDIT_IDENTITY_ENABLED',
  'DIDIT_API_KEY',
  'DIDIT_WORKFLOW_ID',
  'DIDIT_WEBHOOK_SECRET',
  'STRIPE_IDENTITY_ENABLED',
] as const

const ORIGINAL = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))

afterEach(() => {
  for (const name of NAMES) {
    const value = ORIGINAL[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

describe('onlineIdentityProvider', () => {
  it('chooses Didit, then Stripe, then off for every flag and credential combination', () => {
    const diditFlags = [undefined, 'true', 'false', 'TRUE', '1', ' true ', '']
    const stripeFlags = [undefined, 'true', 'false', 'TRUE', '1', ' true ']
    const credentials = [undefined, 'set', '   ']

    for (const diditFlag of diditFlags) {
      for (const stripeFlag of stripeFlags) {
        for (const apiKey of credentials) {
          for (const workflowId of credentials) {
            for (const webhookSecret of credentials) {
              assign('DIDIT_IDENTITY_ENABLED', diditFlag)
              assign('STRIPE_IDENTITY_ENABLED', stripeFlag)
              assign('DIDIT_API_KEY', apiKey === 'set' ? 'key' : apiKey)
              assign('DIDIT_WORKFLOW_ID', workflowId === 'set' ? 'wf' : workflowId)
              assign(
                'DIDIT_WEBHOOK_SECRET',
                webhookSecret === 'set' ? 'secret' : webhookSecret
              )

              const diditReady =
                diditFlag === 'true' &&
                apiKey === 'set' &&
                workflowId === 'set' &&
                webhookSecret === 'set'
              const expected = diditReady ? 'didit' : stripeFlag === 'true' ? 'stripe' : null
              expect(onlineIdentityProvider()).toBe(expected)
            }
          }
        }
      }
    }
  })
})

function assign(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}
