import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'

import type { EvaluateTestSuite, VarValue } from 'promptfoo'

import { auditRun } from './audit.js'
import { captureSourceIdentity, initializeRun, saveJson } from './provenance.js'
import type { JsonValue } from './provenance.js'
import type { VerdictKind } from '../probity-verdict.js'
import ProvenanceProvider, { loadPromptfoo } from './provider.js'
import type { ProviderSettings } from './provider.js'

export type ExperimentCase = {
  id: string
  expected: VerdictKind
  description?: string
  vars: Record<string, VarValue>
}

export type ExperimentConfiguration = {
  description: string
  timeoutMs: number
  cases: ExperimentCase[]
  providers: Record<string, ProviderSettings>
  defaultTest: NonNullable<EvaluateTestSuite['defaultTest']>
  originalConfig: JsonValue
}

export type Experiment = {
  name: string
  root: string
  sourcePaths: string[]
  requiredEnvironment?: string[]
  loadConfiguration: () => Promise<ExperimentConfiguration>
  generatePrompt: (vars: Record<string, VarValue>) => Promise<string>
}

function positiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1)
    throw new Error('Repeat and concurrency must be positive integers')
  return number
}

function readOptions(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      exploratory: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'validate-only': { type: 'boolean', default: false },
      repeat: { type: 'string' },
      'max-concurrency': { type: 'string' },
      'env-file': { type: 'string' },
    },
    strict: true,
  })
  return values
}

type Options = ReturnType<typeof readOptions>

async function loadConfiguration(experiment: Experiment, options: Options) {
  const environmentPath = options['env-file']
    ? await realpath(options['env-file'])
    : undefined
  if (environmentPath) process.loadEnvFile(environmentPath)
  const config = await experiment.loadConfiguration()
  const repetitions = positiveInteger(options.repeat, 1)
  const concurrency = positiveInteger(options['max-concurrency'], 1)
  if (!config.cases.length || !Object.keys(config.providers).length)
    throw new Error('An experiment needs cases and providers')
  if (new Set(config.cases.map((test) => test.id)).size !== config.cases.length)
    throw new Error('Case IDs must be unique')
  return {
    root: experiment.root,
    environmentPath,
    excludedSourcePaths: environmentPath ? [environmentPath] : [],
    config,
    repetitions,
    concurrency,
    cases: config.cases,
  }
}

type LoadedConfiguration = Awaited<ReturnType<typeof loadConfiguration>>

function configurePromptfooEnvironment(root: string, timeoutMs: number): void {
  process.env.REQUEST_TIMEOUT_MS = String(timeoutMs)
  process.env.PROMPTFOO_CONFIG_DIR = path.join(root, '.promptfoo', 'state')
  process.env.PROMPTFOO_DISABLE_TELEMETRY = '1'
  process.env.PROMPTFOO_DISABLE_UPDATE = '1'
  process.env.PROMPTFOO_CACHE_ENABLED = 'false'
}

async function capturePrompts(experiment: Experiment, cases: ExperimentCase[]) {
  const prompts: Record<string, { text: string; expected: VerdictKind }> = {}
  for (const test of cases)
    prompts[test.id] = {
      text: await experiment.generatePrompt(test.vars),
      expected: test.expected,
    }
  return prompts
}

function captureProviders(
  providers: Record<string, ProviderSettings>,
): Record<string, ProviderSettings> {
  return Object.fromEntries(
    Object.entries(providers).map(([key, provider]) => [
      key,
      {
        ...provider,
        environment: Object.fromEntries(
          Object.keys(provider.environment).map((name) => [
            name,
            process.env[name] ?? null,
          ]),
        ),
      },
    ]),
  )
}

async function readPromptfooVersion(root: string): Promise<string> {
  const version = (
    JSON.parse(
      await readFile(
        path.join(root, 'node_modules/promptfoo/package.json'),
        'utf8',
      ),
    ) as { version: string }
  ).version
  return version
}

async function prepareRun(
  experiment: Experiment,
  loaded: LoadedConfiguration,
  options: Options,
) {
  const {
    root,
    environmentPath,
    excludedSourcePaths,
    config,
    repetitions,
    concurrency,
    cases,
  } = loaded
  const initial = await captureSourceIdentity(
    root,
    excludedSourcePaths,
    experiment.sourcePaths,
  )
  if (!options.exploratory && initial.gitStatus)
    throw new Error(
      'Planned runs require a clean Git worktree. Commit changes or use --exploratory.',
    )
  configurePromptfooEnvironment(root, config.timeoutMs)
  const prompts = await capturePrompts(experiment, cases)
  const providers = captureProviders(config.providers)
  const promptfooVersion = await readPromptfooVersion(root)
  const { manifest, directory } = await initializeRun({
    root,
    excludedSourcePaths,
    sourcePaths: experiment.sourcePaths,
    config: {
      experiment: experiment.name,
      promptfooVersion,
      configuration: config.originalConfig,
      providers,
      runtime: {
        repetitions,
        concurrency,
        cache: false,
        retries: 0,
        timeoutMs: config.timeoutMs,
        dryRun: options['dry-run'] ?? false,
        environmentFile: environmentPath ?? null,
      },
    },
    prompts,
    mode: options.exploratory ? 'exploratory' : 'planned',
    repetitions,
    concurrency,
  })
  console.log(`Run ${manifest.runId}\nArtifacts: ${directory}`)
  return {
    ...loaded,
    experiment,
    initial,
    prompts,
    providers,
    manifest,
    directory,
  }
}

type PreparedRun = Awaited<ReturnType<typeof prepareRun>>

function createSuite(run: PreparedRun, description: string): EvaluateTestSuite {
  const { root, config, cases, prompts, providers, manifest, directory } = run
  return {
    description,
    // Captured inputs are fixed before calls. The case ID selects the prompt.
    prompts: [
      ({ vars }) => {
        const prompt = prompts[String(vars.caseId)]
        if (!prompt) throw new Error('Unknown case ID')
        return prompt.text
      },
    ],
    providers: Object.keys(providers).map(
      (name) =>
        new ProvenanceProvider(name, {
          root,
          manifest,
          directory,
          providers,
        }),
    ),
    defaultTest: config.defaultTest,
    tests: cases.map((test) => ({
      description: test.description ?? test.id,
      vars: { ...test.vars, caseId: test.id },
    })),
    sharing: false,
    writeLatestResults: true,
  }
}

async function evaluateRun(run: PreparedRun): Promise<boolean> {
  for (const key of run.experiment.requiredEnvironment ?? []) {
    if (!process.env[key])
      throw new Error(
        `${key} is required. Use --env-file to load it explicitly.`,
      )
  }
  const promptfoo = await loadPromptfoo()
  promptfoo.cache.disableCache()
  const { config, manifest, directory, repetitions, concurrency } = run
  const description = `${config.description} | run ${manifest.runId} | git ${manifest.gitCommit.slice(0, 7)} | ${manifest.mode}`
  const evaluation = await promptfoo.evaluate(createSuite(run, description), {
    repeat: repetitions,
    maxConcurrency: concurrency,
    cache: false,
    showProgressBar: false,
  })
  const summary = await evaluation.toEvaluateSummary()
  await saveJson(path.join(directory, 'results.json'), {
    evaluationId: evaluation.id,
    description,
    results: summary,
  })
  return summary.stats.failures > 0 || summary.stats.errors > 0
}

async function executeAndAuditRun(
  run: PreparedRun,
  options: Options,
): Promise<void> {
  const { root, initial, manifest, directory, providers } = run
  let runError: string | undefined
  let failed = false
  try {
    if (
      Object.entries(initial).some(
        ([key, value]) => value !== manifest[key as keyof typeof initial],
      )
    )
      throw new Error('Source changed during run preparation')
    if (!options['dry-run']) failed = await evaluateRun(run)
  } catch (error) {
    runError = error instanceof Error ? error.message : String(error)
  }
  const audit = await auditRun({
    root,
    manifest,
    directory,
    providers,
    dryRun: options['dry-run'] ?? false,
    ...(runError ? { runError } : {}),
  })
  console.log(JSON.stringify(audit, null, 2))
  if (audit.status === 'invalid') process.exitCode = 1
  else if (failed) process.exitCode = 100
}

export async function runExperiment(
  experiment: Experiment,
  args = process.argv.slice(2),
): Promise<void> {
  const options = readOptions(args)
  const loaded = await loadConfiguration(experiment, options)
  if (options['validate-only']) {
    console.log(
      `${experiment.name}: configuration is valid (${loaded.cases.length} cases, ${Object.keys(loaded.config.providers).length} providers).`,
    )
    return
  }
  const run = await prepareRun(experiment, loaded, options)
  await executeAndAuditRun(run, options)
}
