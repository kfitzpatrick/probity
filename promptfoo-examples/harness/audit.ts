import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

import { checkSource, hash, saveJson } from './provenance.js'
import type { RunManifest } from './provenance.js'
import type { ProviderSettings } from './provider.js'
import type { ProviderResponse } from 'promptfoo'

type AttemptRecord = {
  runId: string
  attemptId: string
  model: string
  caseId: string
  repetition: number
  startedAt: string
  promptSha256: string
  providerConfigHash: string
  auditError: string | null
  providerError: unknown
  classification: { correctness: string; format: string }
  response: ProviderResponse
}

export async function auditRun(options: {
  root: string
  directory: string
  manifest: RunManifest
  providers: Record<string, ProviderSettings>
  dryRun?: boolean
  runError?: string
}) {
  const { root, directory, manifest, providers } = options
  const errors: string[] = []
  if (options.runError) errors.push(options.runError)
  if (
    JSON.stringify((manifest.config as { providers?: unknown })?.providers) !==
    JSON.stringify(providers)
  )
    errors.push('Provider configuration differs from run manifest')
  try {
    await checkSource(root, manifest)
  } catch (error) {
    errors.push(String(error))
  }
  try {
    if (
      hash(await readFile(path.join(directory, 'config.json'), 'utf8')) !==
      manifest.configHash
    )
      errors.push('Saved configuration hash mismatch')
    for (const prompt of Object.values(manifest.prompts)) {
      if (
        hash(await readFile(path.join(directory, prompt.file), 'utf8')) !==
        prompt.sha256
      )
        errors.push(`Saved prompt hash mismatch: ${prompt.file}`)
    }
  } catch (error) {
    errors.push(`Cannot read saved inputs: ${String(error)}`)
  }
  const files = await readdir(path.join(directory, 'attempts')).catch(
    () => [] as string[],
  )
  const expected = new Set<string>()
  if (!options.dryRun) {
    for (const model of Object.keys(providers))
      for (const caseId of Object.keys(manifest.prompts))
        for (let repeat = 0; repeat < manifest.repetitions; repeat++)
          expected.add(JSON.stringify([model, caseId, repeat]))
  }
  const seen = new Set<string>()
  const ids = new Set<string>()
  const counts = {
    correct: 0,
    incorrect: 0,
    unscored: 0,
    formatErrors: 0,
    providerErrors: 0,
    controlErrors: 0,
  }
  const byModel: Record<string, typeof counts> = {}
  for (const file of files.filter((name) => name.endsWith('.response.json'))) {
    try {
      const row = JSON.parse(
        await readFile(path.join(directory, 'attempts', file), 'utf8'),
      ) as AttemptRecord
      const key = JSON.stringify([row.model, row.caseId, row.repetition])
      if (!expected.has(key) || seen.has(key))
        errors.push(`Unexpected or duplicate attempt: ${key}`)
      if (ids.has(row.attemptId))
        errors.push(`Duplicate attempt ID: ${row.attemptId}`)
      ids.add(row.attemptId)
      seen.add(key)
      if (
        row.runId !== manifest.runId ||
        row.promptSha256 !== manifest.prompts[row.caseId]?.sha256 ||
        row.providerConfigHash !== hash(JSON.stringify(providers[row.model]))
      )
        errors.push(`Provenance mismatch: ${file}`)
      if (row.response.cached) errors.push(`Cached response: ${file}`)
      if (row.auditError) errors.push(`Control failed: ${row.auditError}`)
      const startedFile = file.replace('.response.json', '.started.json')
      const started = JSON.parse(
        await readFile(path.join(directory, 'attempts', startedFile), 'utf8'),
      ) as Partial<AttemptRecord>
      for (const field of [
        'runId',
        'attemptId',
        'model',
        'caseId',
        'repetition',
        'startedAt',
        'promptSha256',
        'providerConfigHash',
      ] as const) {
        if (started[field] !== row[field])
          errors.push(`Started provenance mismatch (${field}): ${file}`)
      }
      const modelCounts = (byModel[row.model] ??= {
        correct: 0,
        incorrect: 0,
        unscored: 0,
        formatErrors: 0,
        providerErrors: 0,
        controlErrors: 0,
      })
      for (const target of [counts, modelCounts]) {
        if (row.classification.correctness === 'correct') target.correct++
        else if (row.classification.correctness === 'incorrect')
          target.incorrect++
        else target.unscored++
        if (row.classification.format === 'invalid') target.formatErrors++
        if (row.providerError) target.providerErrors++
        if (row.auditError) target.controlErrors++
      }
    } catch (error) {
      errors.push(`Cannot audit ${file}: ${String(error)}`)
    }
  }
  for (const file of files.filter((name) => name.endsWith('.started.json'))) {
    if (!files.includes(file.replace('.started.json', '.response.json')))
      errors.push(`Incomplete attempt: ${file}`)
  }
  for (const key of expected)
    if (!seen.has(key)) errors.push(`Missing attempt: ${key}`)
  const result = {
    status: errors.length
      ? 'invalid'
      : options.dryRun
        ? 'preflight-only'
        : 'valid',
    runId: manifest.runId,
    expectedAttempts: expected.size,
    recordedAttempts: ids.size,
    counts,
    byModel,
    errors,
  }
  await saveJson(path.join(directory, 'audit.json'), result)
  return result
}
