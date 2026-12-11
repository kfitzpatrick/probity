import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { runExperiment } from './run.js'

it('preflights another experiment with its own paths, source files and Probity verdicts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'shared-harness-'))
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const network = vi.fn().mockRejectedValue(new Error('Unexpected network'))
  vi.stubGlobal('fetch', network)
  for (const key of [
    'REQUEST_TIMEOUT_MS',
    'PROMPTFOO_CONFIG_DIR',
    'PROMPTFOO_DISABLE_TELEMETRY',
    'PROMPTFOO_DISABLE_UPDATE',
    'PROMPTFOO_CACHE_ENABLED',
  ])
    vi.stubEnv(key, process.env[key])
  try {
    await mkdir(join(root, 'another-example'))
    await mkdir(join(root, 'node_modules/promptfoo'), { recursive: true })
    await writeFile(join(root, 'another-example/input.txt'), 'example input')
    await writeFile(
      join(root, 'node_modules/promptfoo/package.json'),
      '{"version":"test-fixture"}',
    )
    execFileSync('git', ['init', '-q', root])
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
    await runExperiment(
      {
        name: 'another-example',
        root,
        sourcePaths: ['another-example'],
        generatePrompt: (vars) => {
          if (typeof vars.change !== 'string')
            throw new Error('Expected change text')
          return Promise.resolve(`Judge ${vars.change}`)
        },
        loadConfiguration: () =>
          Promise.resolve({
            description: 'Independent example',
            timeoutMs: 1000,
            providers: {
              example: {
                id: 'unused-in-preflight',
                config: {},
                environment: {},
              },
            },
            cases: [
              {
                id: 'answer',
                expected: 'pass',
                vars: { change: 'add one test' },
              },
            ],
            defaultTest: {},
            originalConfig: { purpose: 'test' },
          }),
      },
      ['--dry-run'],
    )
    const report: unknown = JSON.parse(String(log.mock.calls.at(-1)?.[0]))
    expect(report).toMatchObject({
      status: 'preflight-only',
      expectedAttempts: 0,
    })
    const runId = (report as { runId: string }).runId
    const directory = join(root, '.promptfoo/runs', runId)
    const manifest: unknown = JSON.parse(
      await readFile(join(directory, 'manifest.json'), 'utf8'),
    )
    expect(manifest).toMatchObject({
      sourcePaths: ['another-example'],
      prompts: { answer: { expected: 'pass' } },
      sourceFiles: {
        'another-example/input.txt': expect.any(String) as unknown,
      },
    })
    expect(await readFile(join(directory, 'prompts/case-1.txt'), 'utf8')).toBe(
      'Judge add one test',
    )
    expect(network).not.toHaveBeenCalled()
  } finally {
    log.mockRestore()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
