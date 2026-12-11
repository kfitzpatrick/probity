# Shared Probity experiment harness

This directory contains the tooling shared by Probity promptfoo experiments.
Promptfoo owns evaluation and built-in model-provider behavior.
The harness adds reproducible inputs, run identity, and provenance checks.

| File            | Responsibility                                                                          |
| --------------- | --------------------------------------------------------------------------------------- |
| `run.ts`        | Command options, preparation, prompt capture, evaluation, results, and final audit      |
| `provenance.ts` | Git identity, selected source snapshots, configuration and prompt hashes, and manifests |
| `provider.ts`   | Thin built-in provider delegation with attempt records and provenance checks            |
| `audit.ts`      | Input integrity, completion checks, and separate outcome counts                         |

The shared [Probity verdict helper](../probity-verdict.ts) reads the standard `{kind, reason}` response.
Expected verdicts remain `pass` or `violation`.
The harness separates correctness, format errors, provider errors, and control errors.
Reason content remains available for post-experiment analysis.

An example supplies ordinary values and functions to `runExperiment`:

- Its name and repository root.
- The source files and directories to snapshot.
- A configuration loader with cases, expected verdicts, provider settings, and assertions.
- Its prompt generator.
- The names of required credential environment variables.

The [TDD entry point](../tdd/run.ts) shows this boundary.
Its [configuration loader](../tdd/configuration.ts) keeps TDD fixture validation and model selection outside the harness.
The harness uses `caseId` in evaluation variables to correlate captured prompts and results.

The wrapper accepts public promptfoo provider settings.
`openAiSettings` is a convenience function for the current OpenAI comparisons.
It is separate from the shared Probity verdict format.
There is no custom HTTP transport or API response parser.

Run artifacts use schema version 3 and remain under `.promptfoo/runs/<run-id>/`.
Source snapshots include the paths selected by the example. They are never model inputs.
Completed evaluations use checkout-local promptfoo state in `.promptfoo/state/`.

Unit tests for shared controls live here.
The Probity verdict tests live beside the verdict helper.
Each example retains its own integration tests.
