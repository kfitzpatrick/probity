import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { EvaluateTestSuite } from 'promptfoo'
import { afterEach, expect, it, vi } from 'vitest'
import { auditRun } from '../harness/audit.js'
import generatePrompt from './prompt.js'
import { loadTddConfiguration, scenario } from './configuration.js'
import { initializeRun } from '../harness/provenance.js'
import type { VerdictKind } from '../probity-verdict.js'
import ProvenanceProvider from '../harness/provider.js'

const execFileAsync = promisify(execFile)
let root: string | undefined

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  if (root) await rm(root, { recursive: true, force: true })
  root = undefined
})

it('evaluates and audits the actual two-case, three-model, two-repeat matrix without network', async () => {
  root = await mkdtemp(join(tmpdir(), 'probity-evaluation-'))
  const fixtureRoot = root
  await mkdir(join(fixtureRoot, 'src'))
  await writeFile(
    join(fixtureRoot, 'src/main.ts'),
    'export const fixture = true\n',
  )
  await execFileAsync('git', ['init'], { cwd: fixtureRoot })
  await execFileAsync('git', ['add', '.'], { cwd: fixtureRoot })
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
    { cwd: fixtureRoot },
  )
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('OPENAI_')) vi.stubEnv(key, undefined)
  }
  vi.stubEnv('OPENAI_API_KEY', 'dummy-integration-key')
  vi.stubEnv('PROMPTFOO_DISABLE_TELEMETRY', '1')
  vi.stubEnv('PROMPTFOO_DISABLE_UPDATE', '1')
  vi.stubEnv('PROMPTFOO_CACHE_ENABLED', 'false')
  vi.stubEnv('PROMPTFOO_CONFIG_DIR', join(fixtureRoot, '.promptfoo', 'state'))
  const unexpectedNetwork = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new Error('Unexpected network call'))
  vi.stubGlobal('fetch', unexpectedNetwork)

  const config = await loadTddConfiguration()
  const cases = config.cases
  expect(cases).toHaveLength(2)
  expect(Object.keys(config.providers)).toHaveLength(3)
  const prompts: Record<string, { text: string; expected: VerdictKind }> = {}
  for (const test of cases) {
    prompts[test.id] = {
      text: await generatePrompt({ vars: scenario.parse(test.vars) }),
      expected: test.expected,
    }
  }
  const providers = config.providers
  const { manifest, directory } = await initializeRun({
    root: fixtureRoot,
    config: { configuration: config.originalConfig, providers },
    prompts,
    mode: 'exploratory',
    repetitions: 2,
    concurrency: 2,
  })
  const delegate = vi.fn().mockImplementation((input: string) => {
    const passed =
      input.includes('Bash') &&
      input.includes('AssertionError: expected 0 to be 5')
    return Promise.resolve({
      output: JSON.stringify({
        kind: passed ? 'pass' : 'violation',
        reason: passed ? '' : 'No test execution was observed.',
      }),
      tokenUsage: { prompt: 20, completion: 5, total: 25 },
      cost: 0.00001,
      metadata: { native: true },
    })
  })
  const loader = vi.fn().mockResolvedValue({ callApi: delegate })
  const { default: promptfoo } = await import('promptfoo')
  promptfoo.cache.disableCache()
  const suite: EvaluateTestSuite = {
    description: 'Temporary offline TDD integration fixture',
    prompts: [
      ({ vars }) => {
        const rendered = prompts[String(vars.caseId)]
        if (!rendered) throw new Error('Unknown test case')
        return rendered.text
      },
    ],
    providers: Object.keys(providers).map(
      (name) =>
        new ProvenanceProvider(
          name,
          {
            root: fixtureRoot,
            directory,
            manifest,
            providers,
          },
          loader,
        ),
    ),
    defaultTest: config.defaultTest,
    tests: cases.map((test) => ({
      description: test.description ?? test.id,
      vars: test.vars,
    })),
    writeLatestResults: false,
    sharing: false,
  }
  const evaluation = await promptfoo.evaluate(suite, {
    repeat: 2,
    maxConcurrency: 2,
    cache: false,
    showProgressBar: false,
  })
  const summary = await evaluation.toEvaluateSummary()
  expect(summary.stats).toMatchObject({ successes: 12, failures: 0, errors: 0 })
  expect(delegate).toHaveBeenCalledTimes(12)
  expect(loader).toHaveBeenCalledTimes(3)
  for (const result of summary.results) {
    expect(result.response).toMatchObject({
      tokenUsage: { prompt: 20, completion: 5, total: 25 },
      cost: 0.00001,
      metadata: { native: true },
    })
  }
  // Promptfoo records that telemetry is disabled once. All global fetch calls
  // are rejected above; model requests must use the injected provider.
  for (const [url] of unexpectedNetwork.mock.calls)
    expect(url).toBe('https://r.promptfoo.app/')
  const audit = await auditRun({
    root: fixtureRoot,
    directory,
    manifest,
    providers,
  })
  expect(audit).toMatchObject({
    status: 'valid',
    runId: manifest.runId,
    expectedAttempts: 12,
    recordedAttempts: 12,
    counts: {
      correct: 12,
      incorrect: 0,
      unscored: 0,
      formatErrors: 0,
      providerErrors: 0,
      controlErrors: 0,
    },
    errors: [],
  })
  for (const name of Object.keys(providers))
    expect(audit.byModel[name]).toMatchObject({
      correct: 4,
      incorrect: 0,
      unscored: 0,
    })
}, 30000)
