import { enforceTdd } from '../../src/rules/enforce-tdd.js'
import type { RawSessionEvent } from '../../src/types.js'

export type Scenario = {
  path: string
  before: string
  content: string
  history: RawSessionEvent[]
}

export default async function generatePrompt({
  vars,
}: {
  vars: Scenario
}): Promise<string> {
  let capturedPrompt: string | undefined

  await enforceTdd({ fastPath: false })(
    { kind: 'write', path: vars.path, content: vars.content },
    {
      readFile: () =>
        Promise.resolve({ kind: 'present', content: vars.before }),
      rawHistory: () => Promise.resolve(vars.history),
      agent: {
        reason: (prompt) => {
          capturedPrompt = prompt
          // Only capture the prompt here. Promptfoo calls the real model.
          return Promise.resolve({ kind: 'pass', reason: '' })
        },
      },
    },
  )

  if (capturedPrompt === undefined) {
    throw new Error('enforceTdd did not request an AI judgment')
  }
  return capturedPrompt
}
