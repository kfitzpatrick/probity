import { execFile } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { CallApiContextParams, ProviderResponse } from 'promptfoo'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ProvenanceProvider, { loadProvider, openAiSettings } from './provider.js'
import type { ModelConfig, RunContext } from './provider.js'
import { hash, initializeRun } from './provenance.js'
import type { VerdictKind } from '../probity-verdict.js'

vi.mock('promptfoo', () => ({ default: { loadApiProvider: vi.fn() } }))

const execFileAsync = promisify(execFile)
const roots: string[] = []
const prompt = 'Judge this TDD interaction.'
const modelConfig: ModelConfig = {
  model: 'gpt-6-luna',
  service_tier: 'default',
}

beforeEach(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('OPENAI_')) vi.stubEnv(key, undefined)
  }
  vi.stubEnv('OPENAI_API_KEY', 'dummy-test-key')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

async function runContext(expected: VerdictKind = 'pass'): Promise<RunContext> {
  const root = await mkdtemp(join(tmpdir(), 'probity-provider-'))
  roots.push(root)
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src/main.ts'), 'export const fixture = true\n')
  await execFileAsync('git', ['init'], { cwd: root })
  await execFileAsync('git', ['add', '.'], { cwd: root })
  await execFileAsync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-m',
      'fixture',
    ],
    { cwd: root },
  )
  const providers = {
    [modelConfig.model]: openAiSettings(modelConfig, 'proj-test'),
  }
  const run = await initializeRun({
    root,
    config: { providers },
    prompts: { case: { text: prompt, expected } },
    mode: 'exploratory',
    repetitions: 2,
    concurrency: 2,
  })
  return { root, ...run, providers }
}

function context(repeatIndex = 0): CallApiContextParams {
  return {
    vars: { caseId: 'case' },
    repeatIndex,
    prompt: { raw: prompt, label: 'test' },
  }
}

function dependencies(
  response: ProviderResponse = {
    output: '{"kind":"pass","reason":""}',
    raw: { native: 'raw response' },
    tokenUsage: { prompt: 10, completion: 5, total: 15, cached: 3 },
    cost: 0.00001,
    cached: false,
    metadata: { responseId: 'resp-test', native: { preserved: true } },
  },
) {
  const callApi = vi.fn().mockResolvedValue(response)
  const loader = vi.fn().mockResolvedValue({ callApi })
  return { callApi, loader, response }
}

async function artifacts(run: RunContext, suffix: string): Promise<unknown[]> {
  const directory = join(run.directory, 'attempts')
  const names = (await readdir(directory)).filter((name) =>
    name.endsWith(suffix),
  )
  return Promise.all(
    names.map(
      async (name) =>
        JSON.parse(await readFile(join(directory, name), 'utf8')) as unknown,
    ),
  )
}

describe('audited builtin provider delegation', () => {
  it.each(['prompt', 'configuration', 'source', 'repetition'])(
    'blocks %s mismatches before loading or calling a provider',
    async (mismatch) => {
      const run = await runContext()
      const { callApi, loader } = dependencies()
      let input = prompt
      let repeat = 0
      if (mismatch === 'prompt') input = 'different prompt'
      if (mismatch === 'configuration') vi.stubEnv('OPENAI_TEMPERATURE', '0.5')
      if (mismatch === 'source')
        await writeFile(join(run.root, 'src/main.ts'), 'changed\n')
      if (mismatch === 'repetition') repeat = 2
      const response = await new ProvenanceProvider(
        modelConfig.model,
        run,
        loader,
      ).callApi(input, context(repeat))
      expect(loader).not.toHaveBeenCalled()
      expect(callApi).not.toHaveBeenCalled()
      expect(response.error).toBeTruthy()
      expect(response.metadata).toMatchObject({
        runId: run.manifest.runId,
        auditError: expect.any(String) as unknown,
        classification: { verdict: null, correctness: 'unscored' },
      })
      expect(await artifacts(run, '.started.json')).toHaveLength(1)
    },
  )

  it('delegates unchanged arguments and preserves native response data', async () => {
    const run = await runContext()
    const { callApi, loader, response: native } = dependencies()
    const inputContext = context()
    const options = { includeLogProbs: true }
    const response = await new ProvenanceProvider(
      modelConfig.model,
      run,
      loader,
    ).callApi(prompt, inputContext, options)
    expect(loader).toHaveBeenCalledExactlyOnceWith(
      run.providers[modelConfig.model],
    )
    expect(callApi).toHaveBeenCalledExactlyOnceWith(
      prompt,
      inputContext,
      options,
    )
    expect(callApi.mock.calls[0]?.[1]).toBe(inputContext)
    expect(callApi.mock.calls[0]?.[2]).toBe(options)
    expect(response).toMatchObject({
      ...native,
      metadata: {
        ...native.metadata,
        classification: { correctness: 'correct', format: 'valid' },
      },
    })
    expect(response.raw).toBe(native.raw)
    expect(response.tokenUsage).toBe(native.tokenUsage)
    const started = await artifacts(run, '.started.json')
    const saved = await artifacts(run, '.response.json')
    expect(started).toHaveLength(1)
    expect(saved).toHaveLength(1)
    expect(started[0]).toMatchObject({
      runId: run.manifest.runId,
      model: modelConfig.model,
      caseId: 'case',
      repetition: 0,
      startedAt: expect.any(String) as unknown,
      promptSha256: hash(prompt),
      providerConfigHash: expect.any(String) as unknown,
    })
    expect(saved[0]).toMatchObject({ response: native })
    expect(
      JSON.stringify({ manifest: run.manifest, started, saved }),
    ).not.toContain('dummy-test-key')
  })

  it('leaves thrown provider errors unscored without retrying', async () => {
    const run = await runContext()
    const { callApi, loader } = dependencies()
    callApi.mockRejectedValue(new Error('rate limited'))
    const response = await new ProvenanceProvider(
      modelConfig.model,
      run,
      loader,
    ).callApi(prompt, context())
    expect(callApi).toHaveBeenCalledTimes(1)
    expect(response.error).toContain('rate limited')
    expect(response.metadata).toMatchObject({
      auditError: null,
      providerError: { message: 'rate limited' },
      classification: { verdict: null, correctness: 'unscored' },
    })
    expect(await artifacts(run, '.response.json')).toHaveLength(1)
  })

  it('preserves a native error and does not classify its output as a violation', async () => {
    const run = await runContext()
    const native = {
      error: 'provider failed',
      output: '{"kind":"violation","reason":"failure"}',
      tokenUsage: { total: 3 },
      metadata: { native: true },
    }
    const { callApi, loader } = dependencies(native)
    const response = await new ProvenanceProvider(
      modelConfig.model,
      run,
      loader,
    ).callApi(prompt, context())
    expect(callApi).toHaveBeenCalledTimes(1)
    expect(response).toMatchObject({
      ...native,
      metadata: {
        native: true,
        classification: { verdict: null, correctness: 'unscored' },
      },
    })
  })

  it('records distinct concurrent attempts under the same run', async () => {
    const run = await runContext()
    const { callApi, loader } = dependencies()
    const provider = new ProvenanceProvider(modelConfig.model, run, loader)
    const responses = await Promise.all([
      provider.callApi(prompt, context(0)),
      provider.callApi(prompt, context(1)),
    ])
    expect(callApi).toHaveBeenCalledTimes(2)
    const ids = responses.map(
      (response) => response.metadata?.attemptId as unknown,
    )
    expect(new Set(ids).size).toBe(2)
    const started = await artifacts(run, '.started.json')
    const saved = await artifacts(run, '.response.json')
    expect(started).toHaveLength(2)
    expect(saved).toHaveLength(2)
    for (const attemptId of ids) {
      expect(started).toContainEqual(
        expect.objectContaining({ runId: run.manifest.runId, attemptId }),
      )
      expect(saved).toContainEqual(
        expect.objectContaining({ runId: run.manifest.runId, attemptId }),
      )
    }
  })
})

describe('builtin Responses provider settings', () => {
  it('loads the public builtin provider with the saved settings', async () => {
    const { default: promptfoo } = await import('promptfoo')
    const backend = { id: () => 'native', callApi: vi.fn() }
    const load = vi.mocked(promptfoo.loadApiProvider).mockResolvedValue(backend)
    const settings = openAiSettings(modelConfig, 'proj-test')
    expect(await loadProvider(settings)).toBe(backend)
    expect(load).toHaveBeenCalledExactlyOnceWith(settings.id, {
      options: { config: settings.config },
    })
  })

  it.each(['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.2-sol'])(
    'configures %s with fixed endpoint, tier, project and retries',
    (model) => {
      vi.stubEnv('OPENAI_BASE_URL', 'https://unexpected.invalid')
      const settings = openAiSettings(
        { model, service_tier: 'default' },
        'proj-test',
      )
      expect(settings).toMatchObject({
        id: `openai:responses:${model}`,
        config: {
          apiBaseUrl: 'https://api.openai.com/v1',
          service_tier: 'default',
          maxRetries: 0,
          headers: { 'OpenAI-Project': 'proj-test' },
        },
      })
      expect(JSON.stringify(settings)).not.toContain('dummy-test-key')
      expect(settings.environment).not.toHaveProperty('OPENAI_API_KEY')
    },
  )
})
