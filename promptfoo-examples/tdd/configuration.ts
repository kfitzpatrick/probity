import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { z } from 'zod'

import type { ExperimentConfiguration } from '../harness/run.js'
import { openAiSettings } from '../harness/provider.js'
import type { JsonValue } from '../harness/provenance.js'

const providerId = z.enum([
  'openai:responses:gpt-6-luna',
  'openai:responses:gpt-6.1-sol',
  'openai:responses:gpt-6.2-sol',
])
const configuration = z.object({
  description: z.string(),
  prompts: z.array(z.literal('file://prompt.ts')).length(1),
  metadata: z.object({
    projectId: z.string().startsWith('proj_'),
    timeoutMs: z.number().int().positive(),
  }),
  providers: z
    .array(
      z.object({
        id: providerId,
        label: z.string(),
        config: z.object({ service_tier: z.literal('default') }).strict(),
      }),
    )
    .length(3),
  defaultTest: z.object({
    vars: z.record(z.string(), z.json()),
    assert: z.array(
      z.object({ type: z.literal('javascript'), value: z.string() }),
    ),
  }),
  tests: z
    .array(
      z.object({
        description: z.string(),
        vars: z.record(z.string(), z.json()),
      }),
    )
    .min(1),
})

export const scenario = z.object({
  caseId: z.string().min(1),
  expected: z.enum(['pass', 'violation']),
  path: z.string(),
  before: z.string(),
  content: z.string(),
  history: z.array(
    z.union([
      z.object({ kind: z.literal('prompt'), text: z.string() }),
      z.object({
        kind: z.literal('action'),
        tool: z.string(),
        toolUseId: z.string(),
        input: z.json(),
        output: z.string(),
      }),
    ]),
  ),
})

export async function loadTddConfiguration(): Promise<ExperimentConfiguration> {
  const config = configuration.parse(
    parse(
      await readFile(
        new URL('./promptfooconfig.yaml', import.meta.url),
        'utf8',
      ),
    ) as unknown,
  )
  if (new Set(config.providers.map((provider) => provider.id)).size !== 3)
    throw new Error('Models must be unique')
  const cases = config.tests.map((test) => {
    const vars = scenario.parse({ ...config.defaultTest.vars, ...test.vars })
    return {
      id: vars.caseId,
      expected: vars.expected,
      description: test.description,
      vars,
    }
  })
  const providers = Object.fromEntries(
    config.providers.map((provider) => {
      const model = provider.id.slice('openai:responses:'.length)
      return [
        model,
        openAiSettings(
          { model, service_tier: provider.config.service_tier },
          config.metadata.projectId,
        ),
      ]
    }),
  )
  return {
    description: config.description,
    timeoutMs: config.metadata.timeoutMs,
    cases,
    providers,
    defaultTest: { assert: config.defaultTest.assert },
    originalConfig: config as JsonValue,
  }
}
