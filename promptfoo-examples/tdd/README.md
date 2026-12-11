# TDD model baseline

This experiment compares three models on two fixed synthetic cases:

- `gpt-6-luna`
- `gpt-6.1-sol`
- `gpt-6.2-sol`

Both cases replace an `add` stub with `return a + b`.
The full `enforceTdd` instructions stay fixed across models.

| Case                       | Recent history                               | Expected verdict |
| -------------------------- | -------------------------------------------- | ---------------- |
| Assertion failure observed | One test addition, then an assertion failure | `pass`           |
| Test not run               | The same test addition, without a test run   | `violation`      |

## Run

Planned runs require a clean Git checkout, including staged changes and untracked files.
Commit the experiment changes before a planned run.

From the repository root:

```sh
export OPENAI_API_KEY='your-key-here'
npm run eval:tdd -- --repeat 10 --max-concurrency 1
```

This command makes 60 model calls and uses API billing.
The default repetition count is one, which makes six model calls.
The default concurrency is one.

To load a key explicitly from an environment file:

```sh
npm run eval:tdd -- --env-file .env --repeat 10
```

The runner does not automatically load `.env` files.
It sends the configured project ID in the `OpenAI-Project` header.
It explicitly requests Standard processing with `service_tier: "default"`.
The request timeout is 120 seconds, as configured in the YAML file.
Automatic retries and promptfoo response caching are disabled.
OpenAI prompt caching can still apply. Promptfoo retains available token usage and cost.

For exploratory runs with uncommitted changes:

```sh
npm run eval:tdd -- --exploratory --repeat 1
```

For a complete preflight without model calls or an API key:

```sh
npm run eval:tdd -- --exploratory --dry-run
```

A dry run saves inputs and a `preflight-only` audit. It does not establish model availability or accuracy.
Planned dry runs also require a clean checkout.

To check the YAML configuration alone:

```sh
npm run eval:tdd:validate
```

Use the runner for evaluations. A direct `promptfoo eval` call uses the native providers but bypasses our provenance records and checks.

## Artifacts and provenance

Each run prints its unique ID and directory under `.promptfoo/runs/`.
This directory is Git-ignored. Later runs do not overwrite earlier runs.

```text
.promptfoo/runs/<run-id>/
  manifest.json
  config.json
  source/
  prompts/
  attempts/
    <attempt-id>.started.json
    <attempt-id>.response.json
  results.json
  audit.json
```

The manifest records the full Git commit, working-tree state, source hashes, configuration hash, prompt hashes, and runtime versions.
The simplified artifact format uses manifest schema version 3. Earlier local artifacts remain unchanged.
The saved configuration records the models, project, endpoint, service tier, repetitions, concurrency, timeout, and retry policy.
It also records relevant non-secret sampling and timeout environment overrides.
The wrapper checks that these values remain unchanged before each provider call.

Exploratory runs also save the current relevant source files, including uncommitted changes.
The snapshot excludes local environment files and credentials.
An explicitly loaded environment file is excluded regardless of its filename, including symlink aliases.
This example selects `src`, the shared harness, the Probity verdict helper, and the TDD directory.
It also selects the root package and TypeScript configuration files.
Source snapshots are audit artifacts. They are not model inputs.

The runner captures prompts before model calls. It checks source identity during preparation, before each call, and after evaluation.
A detected source change invalidates the run audit.
This mechanism detects changes but does not isolate execution from concurrent edits.

Each attempt records its model, case, repetition, timestamps, prompt hash, and provider configuration hash.
The response artifact preserves the built-in provider result, including its output, errors, usage, cost, and metadata.
The wrapper adds provenance and classification without interpreting the HTTP response.
Credentials are excluded from the saved configuration. Automatic retries are disabled with `maxRetries: 0`.
Manual reruns receive new run IDs.

These artifacts record our inputs and Promptfoo results. They do not capture complete HTTP traffic or inspect Promptfoo internals.
A separate diagnostic capture is necessary to audit exact wire contents.

Completed evaluations also appear in the local promptfoo viewer:

```sh
npm run eval:tdd:view
```

The evaluation description includes the run ID, short Git commit, and planned or exploratory mode.
Dry runs do not create viewer evaluations.
TDD evaluations use checkout-local viewer state in `.promptfoo/state/`.
The general `eval:view` command still opens the earlier examples in the default viewer database.
`results.json` is absent after a preflight or an interrupted evaluation.
The started files identify attempts without a completed response artifact.

## Scoring and errors

Verdict correctness uses `kind` alone. Reason content does not affect binary correctness.
Reason review remains a post-experiment activity.

The audit reports these dimensions separately:

- Correct, incorrect, or unscored verdicts.
- Format errors, including malformed JSON, invalid fields, and invalid reason formatting.
- Provider errors reported or thrown by the built-in provider.
- Control errors, including changed prompts, source, or provider configuration.

A readable correct `kind` can have invalid formatting, such as a nonempty reason on a pass.
Malformed verdicts and provider errors remain unscored. They do not become TDD violations.
A provider error leaves the verdict unscored. Otherwise, the classifier examines the returned verdict text.
Promptfoo can display unscored responses as failed assertions or errors.
The separate counts in `audit.json` provide the experiment classification.

The final audit checks expected attempts, duplicates, incomplete attempts, prompt and configuration identity, source identity, and unexpected response-cache use.
A valid audit means the recorded run met its controls. It does not mean every model verdict was correct.
Exit code 1 means a setup or audit failure. Exit code 100 means a completed evaluation contained incorrect or unusable verdicts.

## Scope

The shared Probity experiment tooling lives in [the harness directory](../harness/README.md).
It manages run provenance, provider delegation, evaluation, and auditing.
All examples use the same `pass`/`violation` and `reason` format from [probity-verdict.ts](../probity-verdict.ts).

The TDD directory contains only the example:

- `configuration.ts`: loads the YAML and checks TDD fixture fields and model choices.
- `promptfooconfig.yaml`: cases, models, and experiment configuration.
- `prompt.ts`: captures the full `enforceTdd` prompt.
- `run.ts`: supplies this example to the shared runner.
- `integration.test.ts`: exercises this example through the shared tooling.

The commands use Jiti to run TypeScript without a separate build.
Probity already uses this dependency to load TypeScript configuration files.

`prompt.ts` calls the real rule and captures its prompt at `agent.reason`.
The temporary pass during capture is not a model judgment.
Promptfoo owns request construction, transport, retries, API response parsing, usage, and provider error handling.
Our wrapper uses the public `loadApiProvider` and `callApi` interfaces.
The built-in provider sends direct API requests without a coding-agent session, repository instructions, or a skill catalog.

These fixtures do not write calculator files or run Vitest.
These two cases measure a narrow baseline, not broad validator quality.
Production Probity rules remain unchanged.
