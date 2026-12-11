import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { auditRun } from './audit.js'
import { hash, initializeRun, saveJson } from './provenance.js'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tdd-audit-test-'))
  roots.push(root)
  execFileSync('git', ['init', '-q', root])
  await writeFile(path.join(root, 'package.json'), '{}\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '-qm',
      'fixture',
    ],
    { cwd: root },
  )
  const providers = {
    luna: {
      id: 'openai:responses:luna',
      config: {
        apiBaseUrl: 'https://api.openai.com/v1',
        service_tier: 'default' as const,
        maxRetries: 0 as const,
        headers: {},
      },
      environment: { OPENAI_PROJECT: 'test-project' },
    },
  }
  const run = await initializeRun({
    root,
    config: { providers: structuredClone(providers) },
    prompts: { red: { text: 'fixed prompt', expected: 'pass' } },
    mode: 'planned',
    repetitions: 1,
    concurrency: 1,
  })
  await mkdir(path.join(run.directory, 'attempts'))
  async function record(id: string, overrides = {}) {
    const base = {
      attemptId: id,
      runId: run.manifest.runId,
      model: 'luna',
      caseId: 'red',
      repetition: 0,
      startedAt: run.manifest.startedAt,
      promptSha256: run.manifest.prompts.red!.sha256,
      providerConfigHash: hash(JSON.stringify(providers.luna)),
      auditError: null,
      providerError: null,
      classification: { correctness: 'correct', format: 'valid' },
      response: { cached: false, metadata: { serviceTier: 'default' } },
      ...overrides,
    }
    await saveJson(path.join(run.directory, 'attempts', `${id}.started.json`), {
      runId: base.runId,
      attemptId: base.attemptId,
      model: base.model,
      caseId: base.caseId,
      repetition: base.repetition,
      startedAt: base.startedAt,
      promptSha256: base.promptSha256,
      providerConfigHash: base.providerConfigHash,
    })
    await saveJson(
      path.join(run.directory, 'attempts', `${id}.response.json`),
      base,
    )
  }
  return { root, ...run, providers, record }
}

describe('TDD completion audit', () => {
  it('keeps provider errors separate from experiment validity and correctness', async () => {
    const run = await fixture()
    await run.record('one', {
      providerError: { message: 'Rate limit' },
      classification: { correctness: 'unscored', format: 'unavailable' },
      response: { error: 'Rate limit' },
    })
    const result = await auditRun(run)
    expect(result).toMatchObject({
      status: 'valid',
      expectedAttempts: 1,
      recordedAttempts: 1,
      counts: { correct: 0, unscored: 1, providerErrors: 1 },
    })
    expect(
      JSON.parse(
        await readFile(path.join(run.directory, 'audit.json'), 'utf8'),
      ),
    ).toMatchObject({ status: 'valid' })
  })

  it('detects missing calls and started attempts without completed responses', async () => {
    const run = await fixture()
    await saveJson(
      path.join(run.directory, 'attempts', 'interrupted.started.json'),
      {},
    )
    const result = await auditRun(run)
    expect(result.status).toBe('invalid')
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Missing attempt'),
        expect.stringContaining('Incomplete attempt'),
      ]),
    )
  })

  it('detects duplicate repetitions and cached responses', async () => {
    const run = await fixture()
    await run.record('one')
    await run.record('two', { response: { cached: true } })
    const result = await auditRun(run)
    expect(result.status).toBe('invalid')
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('duplicate attempt'),
        expect.stringContaining('Cached response'),
      ]),
    )
  })

  it('invalidates the audit after source changes', async () => {
    const run = await fixture()
    await run.record('one', {
      response: { metadata: { serviceTier: 'priority' } },
    })
    await writeFile(path.join(run.root, 'package.json'), '{"changed":true}\n')
    const result = await auditRun(run)
    expect(result.status).toBe('invalid')
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('source or Git state changed'),
      ]),
    )
  })

  it('accepts native provider metadata without interpreting returned service tiers', async () => {
    const run = await fixture()
    await run.record('one', {
      response: { output: 'pass', metadata: { serviceTier: 'priority' } },
    })
    expect((await auditRun(run)).status).toBe('valid')
  })

  it('detects changed provider settings and mismatched attempt provenance', async () => {
    const run = await fixture()
    await run.record('one', {
      providerConfigHash: 'changed',
      runId: 'other-run',
    })
    run.providers.luna.environment.OPENAI_PROJECT = 'other-project'
    const result = await auditRun(run)
    expect(result.errors).toEqual(
      expect.arrayContaining([
        'Provider configuration differs from run manifest',
        expect.stringContaining('Provenance mismatch'),
      ]),
    )
  })

  it('detects changed saved prompts and configuration', async () => {
    const run = await fixture()
    await run.record('one')
    await writeFile(path.join(run.directory, 'config.json'), '{}')
    await writeFile(
      path.join(run.directory, run.manifest.prompts.red!.file),
      'changed',
    )
    expect((await auditRun(run)).errors).toEqual(
      expect.arrayContaining([
        'Saved configuration hash mismatch',
        expect.stringContaining('Saved prompt hash mismatch'),
      ]),
    )
  })

  it('detects duplicate IDs and inconsistent started metadata', async () => {
    const run = await fixture()
    await run.record('one')
    await run.record('two', { attemptId: 'one' })
    const file = path.join(run.directory, 'attempts', 'two.started.json')
    const started = JSON.parse(await readFile(file, 'utf8')) as Record<
      string,
      unknown
    >
    await writeFile(
      file,
      JSON.stringify({ ...started, promptSha256: 'changed' }),
    )
    const result = await auditRun(run)
    expect(result.errors).toEqual(
      expect.arrayContaining([
        'Duplicate attempt ID: one',
        expect.stringContaining('Started provenance mismatch'),
      ]),
    )
  })

  it('counts incorrect output, format errors, and control errors separately', async () => {
    const run = await fixture()
    await run.record('one', {
      auditError: 'Prompt differs from run manifest',
      classification: { correctness: 'incorrect', format: 'invalid' },
    })
    const result = await auditRun(run)
    expect(result).toMatchObject({
      status: 'invalid',
      counts: {
        incorrect: 1,
        formatErrors: 1,
        controlErrors: 1,
        providerErrors: 0,
      },
      byModel: { luna: { incorrect: 1, formatErrors: 1, controlErrors: 1 } },
    })
  })

  it('marks a no-call dry run as preflight-only and preserves runner failures', async () => {
    const run = await fixture()
    expect(await auditRun({ ...run, dryRun: true })).toMatchObject({
      status: 'preflight-only',
      expectedAttempts: 0,
      recordedAttempts: 0,
    })
    const failed = await fixture()
    expect(
      await auditRun({ ...failed, dryRun: true, runError: 'Runner stopped' }),
    ).toMatchObject({ status: 'invalid', errors: ['Runner stopped'] })
  })
})
