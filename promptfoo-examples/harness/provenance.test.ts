import { execFile } from 'node:child_process'
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  captureSourceIdentity,
  checkSource,
  hash,
  initializeRun,
  saveJson,
} from './provenance.js'

const execFileAsync = promisify(execFile)
const roots: string[] = []
const sourcePaths = ['src', 'promptfoo-examples/example', 'package.json']
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'probity-provenance-'))
  roots.push(root)
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'promptfoo-examples/example'), { recursive: true })
  await writeFile(join(root, 'src/main.ts'), 'export const value = 1\n')
  await writeFile(
    join(root, 'promptfoo-examples/example/README.md'),
    'Experiment\n',
  )
  await writeFile(join(root, 'package.json'), '{}\n')
  await writeFile(
    join(root, 'promptfoo-examples/example/reference.bin'),
    Buffer.from([0, 255, 128]),
  )
  await git(root, 'init')
  await git(root, 'add', '.')
  await git(
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'fixture',
  )
  return root
}

async function git(root: string, ...args: string[]): Promise<void> {
  await execFileAsync('git', args, { cwd: root })
}

function initialize(root: string, mode: 'planned' | 'exploratory' = 'planned') {
  return initializeRun({
    root,
    sourcePaths,
    mode,
    config: { provider: 'test' },
    prompts: { '../../escape': { text: 'Rendered prompt', expected: 'pass' } },
    repetitions: 2,
    concurrency: 1,
  })
}

describe('experiment provenance', () => {
  it('saves verifiable source, configuration, and safely named prompts in unique directories', async () => {
    const root = await repository()
    const identity = await captureSourceIdentity(root, [], sourcePaths)
    const first = await initialize(root)
    expect(first.manifest).toMatchObject(identity)
    const second = await initialize(root)
    expect(first.directory).not.toBe(second.directory)
    expect(first.manifest.gitCommit).toMatch(/^[a-f0-9]{40}$/)
    expect(
      await readFile(
        join(
          first.directory,
          'source/promptfoo-examples/example/reference.bin',
        ),
      ),
    ).toEqual(Buffer.from([0, 255, 128]))
    expect(first.manifest.sourceFiles['src/main.ts']).toBe(
      hash('export const value = 1\n'),
    )
    expect(
      await readFile(join(first.directory, 'source/src/main.ts'), 'utf8'),
    ).toBe('export const value = 1\n')
    expect(first.manifest.configHash).toBe(
      hash(await readFile(join(first.directory, 'config.json'), 'utf8')),
    )
    expect(
      await readFile(join(first.directory, 'prompts/case-1.txt'), 'utf8'),
    ).toBe('Rendered prompt')
    expect(
      JSON.parse(
        await readFile(join(first.directory, 'manifest.json'), 'utf8'),
      ),
    ).toEqual(first.manifest)
    await expect(checkSource(root, first.manifest)).resolves.toBeUndefined()
  })

  it.each(['untracked', 'tracked', 'staged'])(
    'rejects planned runs with %s changes anywhere in the repository',
    async (kind) => {
      const root = await repository()
      await writeFile(
        join(root, kind === 'tracked' ? 'package.json' : 'unrelated.txt'),
        'changed',
      )
      if (kind === 'staged') await git(root, 'add', '.')
      await expect(initialize(root)).rejects.toThrow('clean Git worktree')
    },
  )

  it('captures exploratory untracked, staged, and unstaged source without environment files', async () => {
    const root = await repository()
    await writeFile(join(root, 'src/main.ts'), 'staged\n')
    await git(root, 'add', 'src/main.ts')
    await writeFile(join(root, 'src/main.ts'), 'unstaged\n')
    await writeFile(join(root, 'promptfoo-examples/example/new.ts'), 'new\n')
    await writeFile(
      join(root, 'promptfoo-examples/example/.env'),
      'SECRET=hidden\n',
    )
    const { manifest, directory } = await initialize(root, 'exploratory')
    expect(manifest.gitStatus).toContain('MM src/main.ts')
    expect(manifest.sourceFiles['promptfoo-examples/example/new.ts']).toBe(
      hash('new\n'),
    )
    expect(
      manifest.sourceFiles['promptfoo-examples/example/.env'],
    ).toBeUndefined()
    expect(await readFile(join(directory, 'source/src/main.ts'), 'utf8')).toBe(
      'unstaged\n',
    )
    await expect(checkSource(root, manifest)).resolves.toBeUndefined()
    await writeFile(join(root, 'src/main.ts'), 'another unstaged edit\n')
    await expect(checkSource(root, manifest)).rejects.toThrow('changed')
  })

  it('excludes an explicit environment file and its symlink without saving credentials', async () => {
    const root = await repository()
    const credentials = join(root, 'promptfoo-examples/example/credentials.env')
    const alias = join(root, 'promptfoo-examples/example/credentials-link.env')
    await writeFile(credentials, 'OPENAI_API_KEY=secret-for-test\n')
    await symlink(credentials, alias)
    const identity = await captureSourceIdentity(
      root,
      [credentials],
      sourcePaths,
    )
    const { manifest, directory } = await initializeRun({
      root,
      config: {},
      prompts: {},
      mode: 'exploratory',
      repetitions: 1,
      concurrency: 1,
      sourcePaths,
      excludedSourcePaths: [credentials],
    })
    expect(manifest).toMatchObject(identity)
    expect(manifest.excludedSourcePaths).toEqual([credentials])
    expect(manifest.gitStatus).toContain('credentials.env')
    expect(manifest.sourceFiles).not.toHaveProperty(
      'promptfoo-examples/example/credentials.env',
    )
    expect(manifest.sourceFiles).not.toHaveProperty(
      'promptfoo-examples/example/credentials-link.env',
    )
    await expect(
      readFile(
        join(directory, 'source/promptfoo-examples/example/credentials.env'),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(
      readFile(
        join(
          directory,
          'source/promptfoo-examples/example/credentials-link.env',
        ),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' })
    expect(
      await readFile(join(directory, 'manifest.json'), 'utf8'),
    ).not.toContain('secret-for-test')
    await writeFile(credentials, 'OPENAI_API_KEY=another-secret-for-test\n')
    await expect(checkSource(root, manifest)).resolves.toBeUndefined()
  })

  it('detects index changes even when worktree contents and porcelain status stay the same', async () => {
    const root = await repository()
    await writeFile(join(root, 'src/main.ts'), 'first staged\n')
    await git(root, 'add', 'src/main.ts')
    await writeFile(join(root, 'src/main.ts'), 'worktree\n')
    const { manifest } = await initialize(root, 'exploratory')
    await writeFile(join(root, 'src/main.ts'), 'second staged\n')
    await git(root, 'add', 'src/main.ts')
    await writeFile(join(root, 'src/main.ts'), 'worktree\n')
    await expect(checkSource(root, manifest)).rejects.toThrow('changed')
  })

  it('detects a new commit and refuses to overwrite saved JSON', async () => {
    const root = await repository()
    const { manifest, directory } = await initialize(root)
    await git(
      root,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'next',
    )
    await expect(checkSource(root, manifest)).rejects.toThrow('changed')
    await expect(
      saveJson(join(directory, 'manifest.json'), {}),
    ).rejects.toMatchObject({ code: 'EEXIST' })
  })
})
