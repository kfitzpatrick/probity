import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { expect, it } from 'vitest'

const execFileAsync = promisify(execFile)

it('prevents implicit dotenv loading before a fresh Promptfoo import', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tdd-environment-'))
  try {
    await writeFile(
      join(directory, '.env'),
      'PROBITY_DOTENV_SENTINEL=unexpected\nOPENAI_API_KEY=unexpected-key\n',
    )
    const env = { ...process.env }
    for (const key of Object.keys(env))
      if (key.startsWith('OPENAI_') || key.startsWith('DOTENV_'))
        delete env[key]
    env.PROMPTFOO_CONFIG_DIR = join(directory, '.promptfoo', 'state')
    env.PROMPTFOO_DISABLE_TELEMETRY = '1'
    const jitiPath = fileURLToPath(
      new URL('../../node_modules/jiti/lib/jiti.mjs', import.meta.url),
    )
    const providerPath = fileURLToPath(
      new URL('./provider.ts', import.meta.url),
    )
    const script = `
      const { createJiti } = await import(${JSON.stringify(jitiPath)});
      globalThis.fetch = () => { throw new Error('Unexpected network call'); };
      const jiti = createJiti(import.meta.url);
      const { loadProvider, openAiSettings } = await jiti.import(${JSON.stringify(providerPath)});
      await loadProvider(openAiSettings({ model: 'gpt-6-luna', service_tier: 'default' }, 'proj-test'));
      if (process.env.PROBITY_DOTENV_SENTINEL || process.env.OPENAI_API_KEY) throw new Error('Implicit dotenv load');
      console.log('No implicit environment file');
    `
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--input-type=module', '-e', script],
      { cwd: directory, env },
    )
    expect(stdout).toContain('No implicit environment file')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 30000)
