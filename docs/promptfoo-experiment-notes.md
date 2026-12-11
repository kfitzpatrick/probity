# Probity experiments with promptfoo

Started: December 10, 2026.

These notes collect questions, variables, and possible experiments. The experiment designs remain open.

We have three directions to explore:

1. Explain the historical false rejection of a valid test addition.
2. Improve validator quality across valid changes and actual violations.
3. Measure baseline Probity performance across models in a vacuum.

**In a vacuum** means a project with Probity installed and no other surrounding context.
The model receives only the inputs that Probity supplies for the selected rule and case.
These inputs include code under change only where Probity includes that code in its request.
Any action history or test evidence enters through the Probity request, without a separate agent conversation.

There is no surrounding coding agent, repository guidance, personal instruction, skill catalog, or unrelated project code.
Each attempt uses a fresh model request. The experiment captures the exact request that Probity produces.
Any required provider instructions remain explicit in the record. A route that adds agent context does not meet this baseline.

This experiment measures model judgments on Probity requests. It does not require an autonomous agent to perform the changes.

The main tension is realism versus control. Production context adds realism, but it also introduces variables that can change without our intent.

### First experiment: TDD model comparison

The full `enforceTdd` instructions remain invariant for most experiments, including this first comparison.
Both existing TDD cases remain fixed while model identity changes.

The initial models are:

- `gpt-6-luna`
- `gpt-6.1-sol`
- `gpt-6.2-sol`

Claude models are a later extension. The first experiment stays with these three OpenAI models.

The `a + b` implementation is acceptable for the case with an observed assertion failure.
The same implementation remains a violation in the case without a test run.

The binary judgment uses `kind`: `pass` or `violation`. Reason content does not affect that judgment or its correctness score.
Response-format checks and provider errors remain separate from verdict correctness.

Probity exposes a rejection explanation through `reason`. Raw reasons remain available for post-experiment analysis.
Reason review does not affect binary scoring in this experiment.
The explanation does not prove which input caused the judgment. Attribution remains uncertain where the reason is unclear.

### TDD context audit: December 10, 2026

A temporary local endpoint captured requests from promptfoo 0.127.0. No paid model calls occurred.
The audit exercised prompt generation, the provider, and the full evaluator with the existing two cases.
Only the endpoint and API credential changed for capture. The credential was a dummy value.

The audit established these properties:

- Repeated prompt generation produced identical text for each case.
- Both prompts included the full instructions, current code, pending code, and fixture history.
- The prompts differed only by the `Bash` record and its assertion-failure output.
- Changes to the expected-verdict label did not change the prompt.
- Full evaluation produced the same inputs as direct calls to the provider.
- The provider selected `/v1/responses` for `openai:gpt-6-luna`.
- The request contained only `model`, `input`, and `text` fields.
- The `input` field contained the exact generated prompt string.
- The `text` field selected ordinary text output. The request did not enforce a JSON schema.
- The request contained no additional instructions, tools, prior conversation, or unrelated project code.
- Reasoning effort, temperature, and output limits were absent from the request. These remain service defaults.
- A mock rejection explanation survived the provider response path unchanged.

| Case                       | Prompt characters | SHA-256                                                            |
| -------------------------- | ----------------- | ------------------------------------------------------------------ |
| Assertion failure observed | 7,331             | `790279c10eda8a5b8ba5d201634581ae7a2924e660b91ceafb0fef4f0e5e0a1a` |
| Test not run               | 7,148             | `750ad60bda0639c078f092feb3275f728911ccb1483a6c38726015dcc486d94d` |

Temporary artifacts: `/private/tmp/probity-tdd-context-audit/`.
Temporary harness: `/private/tmp/probity-tdd-context-audit.mjs`.
These checks establish the client request contents. They do not expose provider-side context or measure model accuracy.
This audit captured the initial Luna configuration as a separate diagnostic exercise.
Normal experiment runs now save public provider configuration and results without complete HTTP traffic capture.

## Variables

### How to control for each

These controls are proposals. In each experiment, the selected variable changes deliberately. The other variables stay fixed where possible.

| Variable               | Possible differences                                                                      | Proposed control                                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Model                  | Family, size, version, reasoning effort, sampling configuration                           | Record exact model identifiers and supported configuration. Compare models on identical cases. Treat reasoning effort as a separate factor. |
| Validator instructions | Wording, exceptions, examples, strictness, treatment of ambiguity                         | Save the exact rendered prompt and its hash. Change one defined instruction component per comparison.                                       |
| Repository guidance    | Presence, content, length, conflicting instructions                                       | Use the same directory and toggle instruction discovery. Compare recorded context. Separate content changes from length changes.            |
| Other instructions     | Global instructions, base messages, developer messages, skills, plugin catalogs           | Record the supplied instructions for every call. Use an isolated configuration where possible. Flag unexpected differences.                 |
| Evidence history       | Length, order, previous denials, repeated attempts, agent explanations                    | Freeze history fixtures. Vary one history feature per comparison. Keep the pending change fixed.                                            |
| Pending change         | Test-only, production, mixed patch, helpers, refactoring, patch size                      | Use fixed patches with explicit expected verdicts. Report results separately for each change category.                                      |
| Test evidence          | No run, assertion failure, infrastructure failure, success, stale or unrelated failure    | Use explicit fixtures for each evidence category. Keep the patch and unrelated history fixed.                                               |
| Evidence presentation  | Raw output, summaries, structure, paths, delimiters, position of decisive facts           | Keep the underlying facts fixed. Change only their presentation. Record the complete rendered input.                                        |
| Execution environment  | Directory, repository files, discovered configuration, tools, permissions                 | Pin repository revisions and dependencies. Record environment details. Disable tool use or record all tool calls.                           |
| Invocation route       | Direct API, Codex SDK, CLI version, message construction, output schema                   | Keep the route fixed within model comparisons where possible. Treat route comparisons as separate experiments.                              |
| Session state          | Fresh or reused session, previous messages, accumulated tool results                      | Start each independent attempt in a fresh session. Study reused sessions separately.                                                        |
| Run conditions         | Concurrency, order, timing, caching, retries, timeouts                                    | Disable response caching. Fix concurrency and retry rules. Randomize or interleave conditions in short time blocks.                         |
| Case selection         | Historical or synthetic cases, repositories, difficulty, valid changes, actual violations | Freeze a labeled case set before comparisons. Reserve separate cases to assess prompt changes. Report results by category.                  |

Some controls cannot freeze the underlying service. A model alias can change over time.
Recorded inputs establish what we supplied, but they do not expose every backend detail.

Repeated calls on one case measure variation for that case. They do not replace a diverse case set.

### OpenAI account and project controls

The user supplied these project details and a dashboard screenshot on December 10, 2026:

- Project name: `Default Project`.
- Project ID: `proj_jzysxlcWYb2z9uTNin1LwjE5`.
- This is the only API project currently configured.
- Project Default Service Tier: `Standard`.
- Allowed tiers: Standard, Flex, Fast, and Ultrafast.

Agreed control: explicitly request Standard processing with `service_tier: "default"` for all three models.
The experiment records the returned tier as well. The TDD configuration now explicitly selects Standard processing.
Other account controls remain unrecorded.
ChatGPT custom instructions do not supply instructions to these direct API calls.
The reviewed API documentation describes no account-wide custom instruction that silently adds text to this request.

| Control                                     | Possible effect                                                  | Proposed record or control                                                         |
| ------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Organization and project identity           | Selects the applicable access, limits, and project configuration | Record identifiers without credentials. Use the same project for all three models. |
| Service tier                                | Changes processing mode, latency, and pricing                    | Specify a common supported tier. Record both requested and returned tiers.         |
| Model access, rate limits, and spend limits | Can cause unavailable models, throttling, or rejected requests   | Keep limits stable. Preserve error codes and all retry attempts.                   |
| Data retention policy                       | Changes storage and some endpoint behavior                       | Record the applicable policy and keep it fixed.                                    |
| Processing region and API endpoint          | Can affect latency and prompt-cache reuse                        | Record both and keep them fixed.                                                   |

Service tier selects how OpenAI serves the request. It is separate from model identity and reasoning effort.
An omitted `service_tier` uses `auto`, which follows the project configuration. The usual project default is `default`.
An explicit `default` selects standard processing. Faster modes have separate availability and pricing.
The returned tier can differ from the requested tier, so both belong in the record.
Our captured Luna requests omitted this field.

The first experiment will check that each model accepts the agreed Standard tier before the full run.

Promptfoo response caching and OpenAI prompt caching are separate.
The `--no-cache` flag disables the promptfoo response cache.
OpenAI can still reuse computation for a prompt prefix and generate a fresh response.
Cached-token usage belongs in the results because caching affects latency and cost.

Sources:

- [ChatGPT custom instructions](https://help.openai.com/en/articles/8096356-chatgpt-custom-instructions)
- [Responses API reference](https://developers.openai.com/api/reference/resources/responses/methods/create)
- [Fast mode and project configuration](https://developers.openai.com/api/docs/guides/fast-mode)
- [API project controls](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)
- [Data controls](https://developers.openai.com/api/docs/guides/your-data)
- [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## Run provenance

### Agreed policy

Planned runs use committed changes. Exploratory runs can use uncommitted changes with an explicit exploratory label.
The provider script manages enforcement and provenance records. It does not create commits automatically.
A Git commit identifies the source revision. Saved configuration and prompt hashes identify the actual experiment inputs.

A run means one complete promptfoo evaluation across all selected models, cases, and repetitions.
An attempt means one call to the built-in provider. Automatic retries are disabled. Manual reruns receive new run IDs.

### Implementation

The TDD example captures the rule prompt and uses the built-in OpenAI Responses provider.
The thin `promptfoo-examples/harness/provider.ts` wrapper delegates through the public `loadApiProvider` and `callApi` interfaces.
Promptfoo owns request construction, HTTP transport, retries, API response parsing, usage, and provider errors.
Our wrapper adds provenance and classifies the returned verdict text. It does not parse API envelopes or call `fetch`.
The direct API route excludes Codex SDK sessions and coding-agent context.

A shared initializer saves one manifest after prompt capture and before model calls.
A small run entry point captures source identity before prompt generation, initializes the manifest, and starts promptfoo.
All provider instances use that same manifest, including calls across models and concurrent attempts.
The provider rejects calls without an initialized manifest.

Run sequence:

1. Assign a unique run ID and the run mode: `planned` or `exploratory`.
2. Record the full Git commit and working-tree status, including staged changes and untracked files.
3. For a planned run, reject a modified working tree before any model call.
4. Save the effective configuration, rendered prompts, source snapshot, versions, and hashes.
5. Set a readable evaluation description with the run ID and short Git commit.
6. For each provider call, check the prompt hash and provider configuration against the manifest.
7. Record attempt identity and save the built-in provider result with provenance metadata.
8. Audit result counts and provenance at completion, including any interrupted or incomplete attempts.

For exploratory runs, the source snapshot includes committed files, staged and unstaged changes, and relevant untracked source files.
The snapshot excludes credentials and local secret files. It includes the rule, prompt generator, provider, fixtures, and configuration.
Runtime configuration records include CLI overrides and supported environment overrides, without secret values.
The provider uses the captured prompts and provider configuration throughout the run.
Source checks occur during preparation, before each call, and after evaluation. A detected change invalidates the audit.
These checks detect edits but do not isolate execution from concurrent source changes.

Run artifacts live in an ignored directory. They do not make a planned run appear modified.
Every run gets a new directory, so a later evaluation cannot overwrite earlier evidence.
An exploratory run remains labeled exploratory after a later commit.

Example layout:

```text
.promptfoo/runs/<run-id>/
  manifest.json
  config.json
  source/
  prompts/
  attempts/
  results.json
  audit.json
```

The manifest records:

- Manifest schema version, experiment name, unique run ID, and start time.
- Planned or exploratory mode, full Git commit, and initial working-tree status.
- Configuration hash, source hashes, dependency-lock hash, and tool versions.
- Case IDs, expected verdicts, and rendered prompt hashes.
- Models and provider configuration, including project ID and service tier.
- Repetition count, concurrency, retry policy, and cache policy.

Each attempt records its run ID, unique attempt ID, case ID, model, repetition, timestamps, prompt hash, and provider configuration hash.
The result preserves Promptfoo output, error, usage, cost, and metadata fields. Credentials are excluded from the saved configuration.
These records do not promise exact HTTP traffic capture. That remains a separate diagnostic exercise.
Audit failures remain separate from format errors, provider errors, and verdict correctness.

Example evaluation description:

```text
TDD model baseline | run <run-id> | git a1b2c3d | planned
```

The description helps people identify the run. Full values in the manifest provide the provenance record.
Runs with the same commit and configuration hash share a source configuration.
A documentation-only commit changes the commit ID but can leave the actual input hashes unchanged.

### Checks

- A planned run with a modified working tree makes zero model calls.
- An exploratory run preserves its source snapshot and exploratory label.
- All models and repetitions share one run manifest and receive the expected prompt hashes.
- A mismatched prompt or provider configuration stops the affected call before it reaches the model.
- Provider errors retain provenance metadata and do not become TDD violations.
- Concurrent calls do not overwrite artifacts. Automatic retries are disabled in the first version.
- The final audit detects missing attempts, duplicate attempt IDs, and unexpected cache use.

The provider, initializer, completion audit, and lifecycle runner live in `promptfoo-examples/harness/`.
The TDD entry point supplies its configuration, prompt generator, source paths, and credential requirement.
`promptfoo-examples/probity-verdict.ts` preserves the shared Probity verdict format.
The extraction changes code organization without a configurable scoring interface.
`npm run eval:tdd:validate` checks configuration without model calls.
`npm run eval:tdd -- --exploratory --dry-run` saves a preflight record without model calls.
`npm run eval:tdd:view` opens checkout-local evaluation results.
Unit and integration checks use mocked model responses. Live model availability and comparative accuracy remain unmeasured.

## Result Judgement

Expected verdicts need explicit reasons before model calls begin. Disputed cases need separate review before they affect model rankings.

| Measure                 | Meaning                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| False rejection rate    | Valid changes incorrectly blocked, divided by valid changes with usable verdicts.                    |
| False acceptance rate   | Actual violations incorrectly allowed, divided by actual violations with usable verdicts.            |
| Consistency             | Agreement across repeated judgments of the same case under the same condition.                       |
| Explanation quality     | Post-experiment analysis of the stated reason. Excluded from binary scoring in the first experiment. |
| Operational reliability | Counts and rates of provider errors, malformed responses, and timeouts across all attempts.          |
| Latency                 | Distribution of response times, including slow responses.                                            |
| Cost                    | Reported token use and monetary cost where available. Unavailable cost data stays explicit.          |

A useful report shows both false rejections and false acceptances. An always-pass validator succeeds on every valid case but misses every actual violation.

Provider errors do not count as correct blocks or reproduced false rejections.
Their separate rate remains visible because production behavior can block changes after these errors.

Reports include counts, denominators, uncertainty intervals, and results by case category.
The weighting of false rejections versus false acceptances remains an open product decision.

Unexpected context differences remain visible in the main results.
Any subset analysis records its exclusions and remains separate from the original comparison.

## Questions to answer

### Explain the historical false rejection

- Which context components increase false rejections for the captured test-only change?
- Does repository guidance affect the verdict through meaning, length, instruction placement, or a combination?
- Do earlier denials encourage another denial despite a valid pending change?
- Does the effect persist across models and repeated time blocks?
- Can every comparison pass an audit of the intended context differences?

### Improve validator quality

- Which prompt changes reduce false rejections without increasing false acceptances?
- Which case categories cause the most errors?
- How much history does the validator need for a reliable judgment?
- Do explicit exceptions help across new cases or only the known historical case?
- How do improvements hold up on cases excluded from prompt development?

### Measure model performance in a vacuum

- What exact inputs does Probity supply for each selected rule and case?
- Does the captured request include the changed code, prior content, action history, and test evidence as expected?
- Are we evaluating the TDD rule first, or a broader set of Probity rules?
- Which models apply the same fixed rule most accurately across the same fixed cases?
- How do model rankings change with case difficulty and reasoning effort?
- What accuracy, latency, and cost tradeoffs does each model offer?
- Which invocation route sends the Probity request without additional agent or project context?
- Which baseline results persist after we restore production context?

### Choose the experiment designs

- Is the first priority diagnosis, prompt improvement, or model comparison?
- What difference in error rates matters enough to change a product decision?
- How many distinct cases and repetitions fit the available budget?
- Which interactions deserve explicit comparisons, such as model and repository guidance?
- What stopping rule will prevent conclusions from depending on repeated inspection of partial results?

## Existing evidence

- [Synthetic TDD example](../promptfoo-examples/tdd/README.md): two cases through the direct API, using the current source prompt.
- [Historical baseline](../promptfoo-examples/baseline/README.md): the frozen prompt through the Codex SDK, with fresh sessions.
- [Repository guidance comparison](../promptfoo-examples/spec-split-audit-guidance-2026-12-10/README.md): guidance present versus omitted in the same directory.

The guidance comparison recorded 48 false rejections in 200 attempts with guidance, versus 14 in 200 without guidance.
The context audit failed because the skill catalog varied across calls. This limits attribution of the difference to repository guidance alone.

The direct API example and historical baseline also differ in cases and prompts.
Their results cannot isolate an invocation-route effect.
