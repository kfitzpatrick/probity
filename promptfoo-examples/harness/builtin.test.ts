import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { loadPromptfoo, loadProvider, openAiSettings } from './provider.js'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'tdd-builtin-'))
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('OPENAI_')) vi.stubEnv(key, undefined)
  }
  vi.stubEnv('OPENAI_API_KEY', 'dummy-builtin-key')
  vi.stubEnv('PROMPTFOO_CONFIG_DIR', directory)
  vi.stubEnv('PROMPTFOO_DISABLE_TELEMETRY', '1')
  const promptfoo = await loadPromptfoo()
  promptfoo.cache.disableCache()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await rm(directory, { recursive: true, force: true })
})

it.each(['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.2-sol'])(
  'uses the real built-in provider for %s with mocked HTTP',
  async (model) => {
    const network = vi.fn<typeof fetch>().mockImplementation((url) => {
      if (url !== 'https://api.openai.com/v1/responses')
        throw new Error('Unexpected network request')
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'resp-test',
            model,
            status: 'completed',
            service_tier: 'default',
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [
                  { type: 'output_text', text: '{"kind":"pass","reason":""}' },
                ],
              },
            ],
            usage: { input_tokens: 12, output_tokens: 5, total_tokens: 17 },
          }),
          { headers: { 'Content-Type': 'application/json' } },
        ),
      )
    })
    vi.stubGlobal('fetch', network)
    const backend = await loadProvider(
      openAiSettings({ model, service_tier: 'default' }, 'proj-test'),
    )
    const result = await backend.callApi('fixed prompt')
    expect(result.error).toBeUndefined()
    expect(result.output).toBe('{"kind":"pass","reason":""}')
    expect(result.tokenUsage).toMatchObject({
      prompt: 12,
      completion: 5,
      total: 17,
    })
    expect(network).toHaveBeenCalledTimes(1)
    const init = network.mock.calls[0]![1]!
    expect(new Headers(init.headers).get('OpenAI-Project')).toBe('proj-test')
    if (typeof init.body !== 'string')
      throw new Error('Expected a JSON request')
    expect(JSON.parse(init.body) as unknown).toMatchObject({
      model,
      input: 'fixed prompt',
      service_tier: 'default',
    })
  },
  30000,
)

it('lets the built-in provider report HTTP errors with retries disabled', async () => {
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response('{"error":{"message":"rate limited"}}', { status: 429 }),
    )
  vi.stubGlobal('fetch', network)
  const backend = await loadProvider(
    openAiSettings(
      { model: 'gpt-6-luna', service_tier: 'default' },
      'proj-test',
    ),
  )
  const result = await backend.callApi('fixed prompt')
  expect(result.error).toContain('429')
  expect(network).toHaveBeenCalledTimes(1)
}, 30000)
