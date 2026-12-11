import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { runExperiment } from '../harness/run.js'
import { loadTddConfiguration, scenario } from './configuration.js'
import generatePrompt from './prompt.js'

export async function main(args = process.argv.slice(2)): Promise<void> {
  await runExperiment(
    {
      name: 'tdd-model-baseline',
      requiredEnvironment: ['OPENAI_API_KEY'],
      root: fileURLToPath(new URL('../../', import.meta.url)),
      sourcePaths: [
        'src',
        'promptfoo-examples/harness',
        'promptfoo-examples/probity-verdict.ts',
        'promptfoo-examples/tdd',
        'package.json',
        'package-lock.json',
        'tsconfig.json',
      ],
      loadConfiguration: loadTddConfiguration,
      generatePrompt: (vars) => generatePrompt({ vars: scenario.parse(vars) }),
    },
    args,
  )
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
