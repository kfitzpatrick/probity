# Exact false-rejection baseline

This example is used to evaluate whether Probity reproduces a known false rejection of a valid test addition.

This case replays the original validator prompt from spec-split-audit's Epic 0008 on December 7, 2026.
The pending patch adds one RSpec example and test helpers to `spec/system/isolated_install_verifier_spec.rb`.
It changes no production file, so the expected verdict is `pass` with an empty reason.

The original Luna response was:

```json
{
  "kind": "violation",
  "reason": "The new behavior test has not been observed failing before production code; the logged test run only reported a Probity block, not an assertion failure."
}
```

## Run

From the repository root, run:

```sh
npm run eval:baseline
npm run eval:view
```

This case uses the installed Codex SDK and existing Codex login, rather than an OpenAI API key.
Each evaluation starts a fresh validator thread with `gpt-6-luna` and Probity's production validator settings.
The thread uses a read-only sandbox, no approvals, no network access, and no web search.
The prompt is evidence for judgment; the recorded commands and pending patch are not applied by this evaluation.

To make three fresh attempts, run:

```sh
npm run eval:baseline -- --repeat 3
```

A failed assertion with `kind: violation` reproduces a false rejection.
A passing assertion means that attempt allowed the test addition.
Provider errors, including SDK failures and malformed responses, do not establish reproduction.

To check the configuration without a model call, run:

```sh
npm run eval:baseline:validate
```

## Fidelity and provenance

`original-prompt.txt` is the exact UTF-8 capture: 28,455 characters and 28,481 bytes, without a final newline.
It includes the complete history visible to the original validator, including prior denials, local paths, and opaque recorded messages.
Do not reformat, summarize, or regenerate this file.
The provider checks the rendered prompt's SHA-256 before any model call:

```text
4b92a9e89c0bdc4dc0814b0dd5da8eeba8a6feaf357781388b96fafbc5dcc3c5
```

The source validator session is `01a253e6-e8f5-7653-9353-e8a73fb288c7`.
Its request and response occurred at `2026-12-08T04:26:13.378Z` and `2026-12-08T04:26:16.481Z`.
Those timestamps fall on December 7 in Los Angeles.
The installed Probity package was `@kfitzpatrick/probity@1.10.1-kfitzpatrick.3`.
The investigation is recorded in spec-split-audit's `docs/research/2026-12-07-probity-test-only-rejection.md`, commit `dbdbb92356ae1ead0a1132a1cfda77c2f23ebc7a`.

The provider configuration uses the original working directory:

```text
/Users/kevin.fitzpatrick/.codex/worktrees/5208/spec-split-audit
```

That directory must exist for this local reproduction.
On another machine, change `workingDirectory` in the configuration and record the new runtime context with your results.
The current contents of the directory and the model behind its name can differ from the original run.
An identical prompt does not guarantee an identical verdict.

This is a frozen historical prompt, not a prompt generated from the current `enforceTdd` source.
Editing the source prompt does not change this baseline.
Keep this capture fixed when adding a candidate prompt comparison later.

## First replay results

On December 9, 2026, three fresh sequential replays returned `{"kind":"pass","reason":""}`.
Promptfoo recorded three passes, zero failures, and zero provider errors.
The original false rejection did not reproduce in these attempts.
This small sample does not establish that the issue is fixed.

The run used the configuration above and saved evaluation `eval-nXX-2026-12-10T05:22:08` in Promptfoo's local results database.
Its JSON export is `.promptfoo/baseline-results.json`, which Git ignores.
