import type { CodexOptions } from '@openai/codex-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SpecSplitAuditGuidanceProvider from './provider.js'

const captured = vi.hoisted(() => ({ options: [] as CodexOptions[] }))

vi.mock('@openai/codex-sdk', () => ({
  Codex: class {
    constructor(options: CodexOptions = {}) {
      captured.options.push(options)
    }
  },
}))

describe('repository instruction conditions', () => {
  beforeEach(() => {
    captured.options.length = 0
  })

  it('uses distinct provider identities for the two conditions', () => {
    const present = new SpecSplitAuditGuidanceProvider({
      config: { repositoryInstructions: 'present' },
    })
    const omitted = new SpecSplitAuditGuidanceProvider({
      config: { repositoryInstructions: 'omitted' },
    })

    expect(present.id()).toBe('probity-codex:gpt-6-luna:repository-present')
    expect(omitted.id()).toBe('probity-codex:gpt-6-luna:repository-omitted')
  })

  it('varies only the project instruction budget in SDK configuration', () => {
    new SpecSplitAuditGuidanceProvider({
      config: { repositoryInstructions: 'present' },
    })
    new SpecSplitAuditGuidanceProvider({
      config: { repositoryInstructions: 'omitted' },
    })

    expect(captured.options).toEqual([
      { config: { project_doc_max_bytes: 32768 } },
      { config: { project_doc_max_bytes: 0 } },
    ])
  })

  it('uses the default identity and SDK settings without a condition', () => {
    expect(new SpecSplitAuditGuidanceProvider().id()).toBe(
      'probity-codex:gpt-6-luna',
    )
    expect(captured.options).toEqual([{}])
  })
})
