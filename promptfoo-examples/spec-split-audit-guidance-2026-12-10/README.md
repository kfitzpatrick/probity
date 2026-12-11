# Spec-split-audit guidance comparison — 2026-12-10

This example is used to evaluate whether spec-split-audit's repository guidance changes how often Probity wrongly rejects a valid test addition.
It reads the unchanged capture from [the baseline example](../baseline/README.md).
Its provider, configuration, tests, and context audit live in this directory.
Promptfoo shows two provider columns for the same case:

| Provider                        | Repository instruction budget | Working directory                  |
| ------------------------------- | ----------------------------- | ---------------------------------- |
| Repository instructions present | 32,768 bytes                  | Original spec-split-audit worktree |
| Repository instructions omitted | Zero bytes                    | The same worktree                  |

Both providers use the frozen prompt and its checksum, `gpt-6-luna`, and the pinned Codex SDK and CLI 0.163.0.
They use the same Codex login, global instructions, skills, working directory, and production validator settings.
Each call starts a fresh thread. The evaluation command disables response caching.
No live project files are edited or renamed.

## Run the comparison

From the Probity repository root, run:

```sh
npm run eval:spec-split-audit-guidance-2026-12-10 -- --repeat 200 --max-concurrency 4 --output .promptfoo/spec-split-audit-guidance-2026-12-10-200.json
```

This command runs 200 attempts per condition, for 400 model calls in total.
Both conditions run in one evaluation and appear side by side in the viewer:

```sh
npm run eval:view
```

To inspect the recorded context after the run, use:

```sh
npm run eval:spec-split-audit-guidance-2026-12-10:verify -- .promptfoo/spec-split-audit-guidance-2026-12-10-200.json
```

The audit requires Python 3 and the local Codex session records.
It makes no model calls.
Keep the JSON export and the session records referenced by its provider metadata.
The export alone does not contain the complete Codex context.

To do a small smoke check first, use:

```sh
npm run eval:spec-split-audit-guidance-2026-12-10 -- --repeat 1 --output .promptfoo/spec-split-audit-guidance-2026-12-10-smoke.json
npm run eval:spec-split-audit-guidance-2026-12-10:verify -- .promptfoo/spec-split-audit-guidance-2026-12-10-smoke.json
```

A model `violation` fails the expected-pass assertion.
SDK or parsing errors remain provider errors and do not count as reproduced false rejections.
An evaluation with a failed assertion can exit with status 100 and still save its results.

## How instructions are omitted

The SDK supports configuration overrides through `new Codex({ config: ... })`.
The omitted condition sets `project_doc_max_bytes` to zero.
In CLI 0.163.0, this skips discovered repository instruction files while retaining the separately loaded global instructions.
The present condition explicitly uses the default 32 KiB budget.
See the [versioned instruction loader](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/core/src/agents_md.rs#L53).

Both conditions keep the original working directory and its configuration.
This avoids the skill and environment changes observed when comparing the project with an empty directory.
The special `probity.config.ts` clarifications are not appended: the provider calls the validator adapter directly.

The control affects repository instruction discovery. It does not disable skills or prevent reads of repository files.
The audit rejects tool calls, which can introduce additional context beyond the initial recorded inputs.

## Evidence and limitations

Earlier directory comparisons produced these false-rejection counts, with zero provider errors:

| Context           | First 200 attempts | Second 200 attempts |
| ----------------- | ------------------ | ------------------- |
| Project directory | 41                 | 81                  |
| Empty directory   | 8                  | 13                  |

Those runs changed directory context as well as repository instructions.
Session inspection found different skill catalogs and environment details, so those runs do not isolate the effect of `AGENTS.md`.

The new audit compares the actual recorded inputs for the two conditions.
It requires the same frozen prompt, global instructions, base instructions, developer messages, skills, environment, model, and validator settings.
It checks that the repository document is exactly the additional instruction text in the present condition.
The resulting `AGENTS.md` wrapper also changes to reflect the repository document's presence.
Session identifiers, timestamps, verdicts, and usage can differ.

The records establish equality of logged inputs apart from repository instructions and their wrapper.
They do not expose every backend request detail or freeze the model behind its name.
Use equal sample sizes in a short time window, and inspect failures separately from provider errors.
If the audit reports other context differences, resolve those differences before attributing a rate change to repository instructions.

The smoke validation makes only one model call per condition.
Its verdicts validate the setup and do not establish comparative failure rates.

## Smoke validation on December 10, 2026

Evaluation `eval-Y7t-2026-12-10T16:57:56` made one call per condition.
Both calls returned `pass`, with zero provider errors.

| Recorded input                                         | Present | Omitted |
| ------------------------------------------------------ | ------- | ------- |
| Codex CLI                                              | 0.163.0 | 0.163.0 |
| Frozen prompt characters                               | 28,455  | 28,455  |
| Global instruction characters                          | 1,760   | 1,760   |
| Repository instruction characters                      | 18,593  | 0       |
| Initial instruction and environment message characters | 21,022  | 2,338   |
| Tool calls                                             | 0       | 0       |

The recorded world state differed only in `agents_md`.
The developer messages, skills, environment, base instructions, model, and validator settings matched.
The repository text matched the live `AGENTS.md` exactly.
Its SHA-256 was `bf2adb434d8596752d09e39f7569721a9f3ea05d2f111769e708dedeeccba1f5`.

The present session was `01a260e3-e586-7f90-95f2-cfc43b66e54a`.
The omitted session was `01a260e4-0ef8-7951-9f19-d4f29c74cdec`.
The local export is `.promptfoo/instructions-smoke.json`.

## First 200 attempts per condition

Evaluation `eval-sMh-2026-12-10T18:15:15` produced these results, with zero provider errors:

| Repository guidance | False rejections | Rate |
| ------------------- | ---------------- | ---- |
| Present             | 48/200           | 24%  |
| Omitted             | 14/200           | 7%   |

The local export is `.promptfoo/repo-guidance-200.json`, from before the example was renamed.
The context audit failed because the supplied skill catalog varied within the batch.
It contained 22,123 characters in 387 sessions and 17,570 characters in 13 sessions.
The shorter catalog omitted 13 plugin skills. Both catalogs included `riff`.
Six present-condition sessions and seven omitted-condition sessions received the shorter catalog.

Excluding those 13 sessions gives this post-hoc subset:

| Repository guidance | False rejections | Rate  |
| ------------------- | ---------------- | ----- |
| Present             | 46/194           | 23.7% |
| Omitted             | 14/193           | 7.3%  |

The observed difference remains, but this subset has unequal sample sizes.
Matching the skill catalog does not replace a passing audit of all recorded context.
The full batch cannot establish that repository instructions were the only varying input.
The cause of the intermittent plugin-catalog variation remains unknown.
