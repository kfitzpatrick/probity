import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { devNull } from 'node:os'
import path from 'node:path'

import type {
  ApiProvider,
  CallApiContextParams,
  CallApiOptionsParams,
  ProviderResponse,
} from 'promptfoo'

import { checkSource, hash, saveJson } from './provenance.js'
import type { JsonValue, RunManifest } from './provenance.js'
import { classify } from '../probity-verdict.js'

export type ModelConfig = { model: string; service_tier: 'default' }

export type ProviderSettings = {
  id: string
  config: Record<string, JsonValue>
  environment: Record<string, string | null>
}

export type RunContext = {
  root: string
  directory: string
  manifest: RunManifest
  providers: Record<string, ProviderSettings>
}

export function openAiSettings(
  config: ModelConfig,
  projectId: string,
): ProviderSettings {
  const headers: Record<string, string> = { 'OpenAI-Project': projectId }
  if (process.env.OPENAI_ORGANIZATION)
    headers['OpenAI-Organization'] = process.env.OPENAI_ORGANIZATION
  const environment = Object.fromEntries(
    [
      'OPENAI_TEMPERATURE',
      'OPENAI_TOP_P',
      'OPENAI_MAX_TOKENS',
      'OPENAI_MAX_COMPLETION_TOKENS',
      'REQUEST_TIMEOUT_MS',
    ].map((key) => [key, process.env[key] ?? null]),
  )
  return {
    id: `openai:responses:${config.model}`,
    config: {
      apiBaseUrl: 'https://api.openai.com/v1',
      service_tier: config.service_tier,
      maxRetries: 0,
      headers,
    },
    environment,
  }
}

export async function loadPromptfoo(): Promise<
  typeof import('promptfoo').default
> {
  // Only the runner's explicit --env-file may load environment files.
  process.env.DOTENV_PATH = devNull
  return (await import('promptfoo')).default
}

export async function loadProvider(
  settings: ProviderSettings,
): Promise<Pick<ApiProvider, 'callApi'>> {
  const promptfoo = await loadPromptfoo()
  return promptfoo.loadApiProvider(settings.id, {
    options: { config: settings.config },
  })
}

export default class ProvenanceProvider {
  private backend: ReturnType<typeof loadProvider> | undefined

  constructor(
    private readonly name: string,
    private readonly run: RunContext,
    private readonly loader: typeof loadProvider = loadProvider,
  ) {
    if (!run?.manifest || !run.directory)
      throw new Error('Initialize a run before calling the TDD provider')
  }

  id(): string {
    return `provenance:${this.name}`
  }

  async callApi(
    prompt: string,
    context?: CallApiContextParams,
    options?: CallApiOptionsParams,
  ): Promise<ProviderResponse> {
    const startedAt = new Date().toISOString()
    const start = performance.now()
    const settings = this.run.providers[this.name]
    const metadata = {
      runId: this.run.manifest.runId,
      attemptId: randomUUID(),
      model: this.name,
      caseId:
        typeof context?.vars.caseId === 'string' ? context.vars.caseId : '',
      repetition: context?.repeatIndex ?? 0,
      startedAt,
      promptSha256: hash(prompt),
      providerConfigHash: hash(JSON.stringify(settings) ?? ''),
    }
    const prefix = path.join(this.run.directory, 'attempts', metadata.attemptId)
    await mkdir(path.dirname(prefix), { recursive: true })
    await saveJson(`${prefix}.started.json`, metadata)
    let response: ProviderResponse
    let auditError: string | null = null
    try {
      await this.checkInputs(metadata)
    } catch (error) {
      auditError = error instanceof Error ? error.message : String(error)
    }
    if (auditError) response = { error: `Run control failed: ${auditError}` }
    else {
      try {
        const backend = await (this.backend ??= this.loader(settings!))
        response = await backend.callApi(prompt, context, options)
      } catch (error) {
        response = {
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
    const expected =
      this.run.manifest.prompts[metadata.caseId]?.expected ?? 'pass'
    const output: unknown = response.output
    const classification = classify(
      !response.error && typeof output === 'string' ? output : undefined,
      expected,
    )
    const record = {
      ...metadata,
      finishedAt: new Date().toISOString(),
      latencyMs: performance.now() - start,
      auditError,
      providerError:
        !auditError && response.error ? { message: response.error } : null,
      classification,
    }
    await saveJson(`${prefix}.response.json`, { ...record, response })
    return { ...response, metadata: { ...response.metadata, ...record } }
  }

  private async checkInputs(metadata: {
    caseId: string
    repetition: number
    promptSha256: string
  }): Promise<void> {
    const expected = this.run.manifest.prompts[metadata.caseId]
    if (!expected || expected.sha256 !== metadata.promptSha256)
      throw new Error('Prompt differs from run manifest')
    if (
      !Number.isInteger(metadata.repetition) ||
      metadata.repetition < 0 ||
      metadata.repetition >= this.run.manifest.repetitions
    )
      throw new Error('Unexpected repetition')
    await checkSource(this.run.root, this.run.manifest)
    const saved = this.run.providers[this.name]
    const recorded = (
      this.run.manifest.config as { providers?: Record<string, unknown> }
    ).providers?.[this.name]
    if (
      !saved ||
      hash(JSON.stringify(saved)) !== hash(JSON.stringify(recorded) ?? '')
    ) {
      throw new Error('Provider configuration differs from run manifest')
    }
    for (const [key, value] of Object.entries(saved.environment)) {
      if ((process.env[key] ?? null) !== value)
        throw new Error('Provider configuration differs from run manifest')
    }
  }
}
