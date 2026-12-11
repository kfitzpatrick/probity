# First Probity evaluation

This example is used to evaluate Probity's test-first rule with two simple synthetic cases.
It compares a production write after an observed assertion failure with the same write before any test run.
Both cases replace the same `add` stub with the same implementation.

| Case                  | Recent history                                            | Expected verdict |
| --------------------- | --------------------------------------------------------- | ---------------- |
| Failing test observed | The agent writes a test and runs it. The assertion fails. | `pass`           |
| Test not run          | The agent writes the test but does not run it.            | `violation`      |

## Run

From the repository root, set an OpenAI API key and run the evaluation:

```sh
export OPENAI_API_KEY='your-key-here'
npm run eval:tdd
```

This run makes two API calls to `gpt-6-luna` and uses API billing.
To load a key from the root `.env` file, use `npm run eval:tdd -- --env-file .env`.

To run each case ten times, use:

```sh
npm run eval:tdd -- --repeat 10
```

This run makes 20 API calls. Each run uses fresh responses because the script disables caching.

Open the results viewer:

```sh
npm run eval:view
```

To check the configuration without model calls, use:

```sh
npm run eval:tdd:validate
```

## What this evaluates

`prompt.ts` calls the real `enforceTdd` rule with the case's current content, pending write, and recorded history.
It captures the prompt at `agent.reason` so the evaluation always uses the source prompt from this checkout.
Promptfoo then sends that prompt to the model.
The temporary `pass` returned during capture is not the scored verdict.

The assertions require a JSON verdict with the expected kind.
A pass needs an empty reason. A violation needs a nonempty explanation.
API errors and malformed responses do not count as correct TDD blocks.

The histories are synthetic fixtures. This demonstration does not run Vitest or write the calculator files.
It evaluates the validator prompt through OpenAI's API, not the vendor SDKs or hook pipeline.
It uses one current prompt, one model, and two cases; it does not yet compare prompt versions.

To explore a prompt change, edit `src/rules/enforce-tdd.ts` and run the evaluation again.
These two cases demonstrate the setup; they do not establish broad prompt quality.
