# Promptfoo translation example

This example uses the translation prompt, models, and assertions from
[Promptfoo's getting-started example](https://github.com/promptfoo/promptfoo/tree/main/examples/getting-started).
The [Promptfoo README](https://github.com/promptfoo/promptfoo#quick-start) links to this example.

The two models each translate two inputs, which produces four results.
Each assertion checks whether the response contains the expected translation.
This example compares models. To compare prompts, add another entry under `prompts`.

## Run the example

From the repository root, set an OpenAI API key:

```sh
export OPENAI_API_KEY='your-key-here'
```

The example sends requests to the OpenAI API and uses API billing.
It does not use Probity's Codex SDK authentication.

Run the evaluation:

```sh
npm run eval:translation
```

Open the results viewer:

```sh
npm run eval:view
```

To load an API key from the root `.env` file, run:

```sh
npm run eval:translation -- --env-file .env
```

The repository ignores `.env`. Do not commit API keys.

## Explore the comparison

Edit `promptfooconfig.yaml` in this directory to change the prompts, models, inputs, or assertions.
Then run the evaluation again.
The evaluation script disables the response cache so each run makes fresh requests.

To check the configuration without API calls, run:

```sh
npm run eval:validate
```
