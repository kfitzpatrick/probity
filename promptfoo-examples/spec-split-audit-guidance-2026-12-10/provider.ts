import { createHash } from 'node:crypto'

import { Codex } from '@openai/codex-sdk'
import type { ProviderResponse } from 'promptfoo'
import { z } from 'zod'

import { codex } from '../../src/vendors/codex/agent.js'

export const PROMPT_SHA256 =
  '4b92a9e89c0bdc4dc0814b0dd5da8eeba8a6feaf357781388b96fafbc5dcc3c5'

type CodexClient = NonNullable<
  NonNullable<Parameters<typeof codex>[0]>['codex']
>

const responseSchema = z.object({
  kind: z.enum(['pass', 'violation']),
  reason: z.string(),
})

export default class SpecSplitAuditGuidanceProvider {
  private readonly model: string
  private readonly workingDirectory: string | undefined
  private readonly repositoryInstructions: 'present' | 'omitted' | undefined
  private readonly client: CodexClient

  constructor(
    options: {
      config?: {
        model?: string
        workingDirectory?: string
        repositoryInstructions?: 'present' | 'omitted'
      }
    } = {},
    client?: CodexClient,
  ) {
    this.model = options.config?.model ?? 'gpt-6-luna'
    this.workingDirectory = options.config?.workingDirectory
    this.repositoryInstructions = options.config?.repositoryInstructions
    this.client =
      client ??
      new Codex(
        this.repositoryInstructions === undefined
          ? {}
          : {
              config: {
                project_doc_max_bytes:
                  this.repositoryInstructions === 'present' ? 32768 : 0,
              },
            },
      )
  }

  id(): string {
    const condition = this.repositoryInstructions
    return `probity-codex:${this.model}${condition === undefined ? '' : `:repository-${condition}`}`
  }

  async callApi(prompt: string): Promise<ProviderResponse> {
    if (createHash('sha256').update(prompt).digest('hex') !== PROMPT_SHA256) {
      return {
        error:
          'The rendered baseline prompt differs from the original capture.',
      }
    }

    let rawResponse: string | undefined
    let sessionId: string | undefined
    const validator = codex({
      model: this.model,
      codex: {
        startThread: (options) => {
          const thread = this.client.startThread({
            ...options,
            ...(this.workingDirectory !== undefined && {
              workingDirectory: this.workingDirectory,
            }),
          })
          return {
            run: async (input) => {
              const turn = await thread.run(input)
              rawResponse = turn.finalResponse
              if ('id' in thread && typeof thread.id === 'string') {
                sessionId = thread.id
              }
              return turn
            },
          }
        },
      },
    })

    const verdict = await validator.reason(prompt)
    // Probity fail-closes SDK errors to violations. Keep them out of model scores.
    if (rawResponse === undefined) return { error: verdict.reason }

    try {
      responseSchema.parse(JSON.parse(rawResponse))
    } catch {
      return {
        error: 'Validator did not return a JSON verdict.',
        output: rawResponse,
      }
    }

    return {
      output: rawResponse,
      metadata: {
        model: this.model,
        workingDirectory: this.workingDirectory ?? process.cwd(),
        promptSha256: PROMPT_SHA256,
        telemetry: verdict.meta,
        sessionId,
        repositoryInstructions: this.repositoryInstructions,
      },
    }
  }
}
