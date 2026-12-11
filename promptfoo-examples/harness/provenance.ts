import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile,
} from 'node:fs/promises'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import { promisify } from 'node:util'
import type { VerdictKind } from '../probity-verdict.js'

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export interface RunManifest {
  schemaVersion: 3
  runId: string
  mode: 'planned' | 'exploratory'
  startedAt: string
  gitCommit: string
  gitStatus: string
  sourceHash: string
  sourceFiles: Record<string, string>
  configHash: string
  config: JsonValue
  prompts: Record<
    string,
    { sha256: string; expected: VerdictKind; file: string }
  >
  repetitions: number
  concurrency: number
  gitIndexHash: string
  nodeVersion: string
  excludedSourcePaths: string[]
  sourcePaths: string[]
}

const execFileAsync = promisify(execFile)
const DEFAULT_SOURCE_PATHS = [
  'src',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
]

export function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function artifactRoot(root: string): string {
  return join(root, '.promptfoo', 'runs')
}

export async function saveJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' })
}

async function gitState(root: string) {
  const options = { cwd: root, maxBuffer: 16 * 1024 * 1024 }
  const { stdout: commit } = await execFileAsync(
    'git',
    ['rev-parse', 'HEAD'],
    options,
  )
  const { stdout: status } = await execFileAsync(
    'git',
    [
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
      '--',
      '.',
      ':(exclude).promptfoo',
    ],
    options,
  )
  const { stdout: index } = await execFileAsync(
    'git',
    [
      'diff',
      '--cached',
      '--binary',
      '--no-ext-diff',
      '--',
      '.',
      ':(exclude).promptfoo',
    ],
    options,
  )
  return {
    gitCommit: commit.trim(),
    gitStatus: status,
    gitIndexHash: hash(index),
  }
}

async function sourceSnapshot(
  root: string,
  excludedSourcePaths: string[] = [],
  sourcePaths: string[] = DEFAULT_SOURCE_PATHS,
) {
  const excluded = new Set(
    excludedSourcePaths.map((path) => resolve(root, path)),
  )
  for (const path of [...excluded]) {
    try {
      excluded.add(await realpath(path))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  async function isExcluded(relative: string): Promise<boolean> {
    if (!excluded.size) return false
    const path = resolve(root, relative)
    if (excluded.has(path)) return true
    try {
      return excluded.has(await realpath(path))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
  const contents: Record<string, Buffer> = {}
  async function walk(sourcePath: string): Promise<void> {
    const absolute = resolve(root, sourcePath)
    const local = relative(root, absolute)
    if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
      throw new Error(
        `Source path must stay inside the repository: ${sourcePath}`,
      )
    }
    const name = basename(absolute)
    if (
      name === '.env' ||
      name.startsWith('.env.') ||
      ['node_modules', '.git', '.promptfoo'].includes(name)
    )
      return
    if (await isExcluded(local)) return
    let entry
    try {
      entry = await lstat(absolute)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    if (entry.isSymbolicLink())
      throw new Error(`Source symlink is not supported: ${local}`)
    if (entry.isDirectory()) {
      for (const child of await readdir(absolute))
        await walk(join(local, child))
    } else if (entry.isFile()) contents[local] = await readFile(absolute)
  }
  for (const sourcePath of sourcePaths) await walk(sourcePath)
  const sourceFiles = Object.fromEntries(
    Object.keys(contents)
      .sort()
      .map((path) => [
        path,
        createHash('sha256').update(contents[path]!).digest('hex'),
      ]),
  )
  return {
    contents,
    sourceFiles,
    sourceHash: hash(JSON.stringify(sourceFiles)),
  }
}

export async function captureSourceIdentity(
  root: string,
  excludedSourcePaths: string[] = [],
  sourcePaths: string[] = DEFAULT_SOURCE_PATHS,
): Promise<
  Pick<RunManifest, 'gitCommit' | 'gitStatus' | 'gitIndexHash' | 'sourceHash'>
> {
  const state = await gitState(root)
  const source = await sourceSnapshot(root, excludedSourcePaths, sourcePaths)
  return { ...state, sourceHash: source.sourceHash }
}

export async function checkSource(
  root: string,
  manifest: RunManifest,
): Promise<void> {
  const state = await captureSourceIdentity(
    root,
    manifest.excludedSourcePaths,
    manifest.sourcePaths,
  )
  if (
    state.gitCommit !== manifest.gitCommit ||
    state.gitStatus !== manifest.gitStatus ||
    state.gitIndexHash !== manifest.gitIndexHash ||
    state.sourceHash !== manifest.sourceHash
  ) {
    throw new Error('Experiment source or Git state changed during the run')
  }
}

export async function initializeRun(options: {
  root: string
  config: JsonValue
  prompts: Record<string, { text: string; expected: VerdictKind }>
  mode: 'planned' | 'exploratory'
  repetitions: number
  concurrency: number
  excludedSourcePaths?: string[]
  sourcePaths?: string[]
}): Promise<{ manifest: RunManifest; directory: string }> {
  const { root, config, prompts, mode, repetitions, concurrency } = options
  const excludedSourcePaths = (options.excludedSourcePaths ?? []).map((path) =>
    resolve(root, path),
  )
  const sourcePaths = options.sourcePaths ?? DEFAULT_SOURCE_PATHS
  const state = await gitState(root)
  if (mode === 'planned' && state.gitStatus !== '') {
    throw new Error(
      'Planned runs require a clean Git worktree, including untracked files',
    )
  }
  const source = await sourceSnapshot(root, excludedSourcePaths, sourcePaths)
  const startedAt = new Date().toISOString()
  const runId = `${startedAt.replaceAll(':', '-')}-${randomUUID()}`
  const directory = join(artifactRoot(root), runId)
  await mkdir(artifactRoot(root), { recursive: true })
  await mkdir(directory)
  const configText = `${JSON.stringify(config, null, 2)}\n`
  const manifest: RunManifest = {
    schemaVersion: 3,
    runId,
    mode,
    startedAt,
    ...state,
    sourceHash: source.sourceHash,
    sourceFiles: source.sourceFiles,
    configHash: hash(configText),
    config: JSON.parse(configText) as JsonValue,
    prompts: Object.fromEntries(
      Object.entries(prompts).map(([id, prompt], index) => [
        id,
        {
          sha256: hash(prompt.text),
          expected: prompt.expected,
          file: `prompts/case-${index + 1}.txt`,
        },
      ]),
    ),
    repetitions,
    concurrency,
    nodeVersion: process.version,
    excludedSourcePaths,
    sourcePaths,
  }
  for (const [relative, contents] of Object.entries(source.contents)) {
    const destination = join(directory, 'source', relative)
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, contents, { flag: 'wx' })
  }
  await saveJson(join(directory, 'config.json'), config)
  await mkdir(join(directory, 'prompts'))
  for (const [index, prompt] of Object.values(prompts).entries()) {
    await writeFile(
      join(directory, 'prompts', `case-${index + 1}.txt`),
      prompt.text,
      { flag: 'wx' },
    )
  }
  await checkSource(root, manifest)
  await saveJson(join(directory, 'manifest.json'), manifest)
  return { manifest, directory }
}
