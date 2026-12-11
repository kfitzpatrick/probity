import { readFileSync } from 'node:fs'

import type { ThreadOptions } from '@openai/codex-sdk'
import { describe, expect, it } from 'vitest'

import SpecSplitAuditGuidanceProvider from './provider.js'

const prompt = readFileSync(
  new URL('../promptfoo-baseline/original-prompt.txt', import.meta.url),
  'utf8',
)
const workingDirectory = '/original/spec-split-audit'

describe('repository instruction comparison provider', () => {
  it('sends the unchanged capture through the production validator settings', async () => {
    let threadOptions: ThreadOptions | undefined
    let receivedPrompt: string | undefined
    const output = '{"kind":"pass","reason":""}'
    const provider = new SpecSplitAuditGuidanceProvider(
      { config: { model: 'gpt-6-luna', workingDirectory } },
      {
        startThread: (options) => {
          threadOptions = options
          return {
            id: 'recorded-session-id',
            run: (input) => {
              receivedPrompt = input
              return Promise.resolve({ finalResponse: output })
            },
          }
        },
      },
    )

    expect(await provider.callApi(prompt)).toMatchObject({
      output,
      metadata: { sessionId: 'recorded-session-id' },
    })
    expect(receivedPrompt).toBe(prompt)
    expect(threadOptions).toEqual({
      model: 'gpt-6-luna',
      workingDirectory,
      skipGitRepoCheck: true,
      sandboxMode: 'read-only',
      approvalPolicy: 'never',
      networkAccessEnabled: false,
      webSearchEnabled: false,
    })
  })

  it('rejects an altered prompt before calling the validator', async () => {
    const result = await new SpecSplitAuditGuidanceProvider().callApi(
      `${prompt}\n`,
    )
    expect(result.error).toContain('differs from the original')
    expect(result.output).toBeUndefined()
  })

  it('keeps a real model rejection as scorable output', async () => {
    const output = '{"kind":"violation","reason":"No failing test."}'
    const provider = new SpecSplitAuditGuidanceProvider(
      {},
      {
        startThread: () => ({
          run: () => Promise.resolve({ finalResponse: output }),
        }),
      },
    )
    expect(await provider.callApi(prompt)).toMatchObject({ output })
  })

  it('reports SDK failure as an error rather than a model rejection', async () => {
    const provider = new SpecSplitAuditGuidanceProvider(
      {},
      {
        startThread: () => ({
          run: () => Promise.reject(new Error('SDK unavailable')),
        }),
      },
    )
    expect(await provider.callApi(prompt)).toEqual({ error: 'SDK unavailable' })
  })

  it.each(['not JSON', '{"kind":"pass"}'])(
    'reports malformed output as an error: %s',
    async (output) => {
      const provider = new SpecSplitAuditGuidanceProvider(
        {},
        {
          startThread: () => ({
            run: () => Promise.resolve({ finalResponse: output }),
          }),
        },
      )
      expect(await provider.callApi(prompt)).toEqual({
        error: 'Validator did not return a JSON verdict.',
        output,
      })
    },
  )
})
