# Spec-split-audit guidance comparison — 2026-12-10

This example compares repository guidance present and omitted for the same captured test addition.
It reads the unchanged prompt and history from [the baseline example](../promptfoo-baseline/README.md).

| Provider                        | Repository instruction budget |
| ------------------------------- | ----------------------------- |
| Repository instructions present | 32,768 bytes                  |
| Repository instructions omitted | Zero bytes                    |

Both providers use the same spec-split-audit working directory, global instructions, model, and validator settings.
The model is `gpt-6-luna`, through the pinned Codex SDK and CLI 0.163.0.
Each call starts a fresh thread. The command disables response caching.
No live project files are edited or renamed.

## Run

From the Probity repository root, run:

```sh
npm run eval:spec-split-audit-guidance-2026-12-10 -- --repeat 200 --max-concurrency 4 --output .promptfoo/spec-split-audit-guidance-2026-12-10-200.json
```

This command makes 200 calls per condition, for 400 model calls in total.
It uses your existing Codex login.
The configured original spec-split-audit worktree must remain available.

Open the two provider columns in the results viewer:

```sh
npm run eval:view
```

The expected verdict is `pass` with an empty reason.
A model `violation` fails that assertion. SDK and parsing failures remain provider errors.
An evaluation with a failed assertion can exit with status 100 and still save its results.

## Instruction control

The omitted condition passes `project_doc_max_bytes=0` through the SDK's configuration overrides.
In CLI 0.163.0, this skips repository instruction discovery while retaining separately loaded global instructions.
The present condition explicitly uses the default 32 KiB budget.
See the [versioned instruction loader](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/core/src/agents_md.rs#L53).

The control does not disable skills or prevent repository reads.
The project's `probity.config.ts` clarifications are not appended because the provider calls the validator adapter directly.
