#!/usr/bin/env python3
"""Audit logged inputs for the same-cwd repository-instruction comparison.

This checks recorded inputs, not unrecorded backend request details. It never
prints instruction text or starts a model. Unknown records fail closed.
"""

import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import sys
import uuid


PROMPT_SHA256 = "4b92a9e89c0bdc4dc0814b0dd5da8eeba8a6feaf357781388b96fafbc5dcc3c5"
VERSION = "0.163.0"
MODEL = "gpt-6-luna"
SEPARATOR = "\n\n--- project-doc ---\n\n"
HERE = Path(__file__).resolve().parent
SDK_PACKAGE = HERE.parents[1] / "node_modules/@openai/codex-sdk/package.json"


class AuditError(ValueError):
    """The recorded comparison does not meet its controls."""


def require(condition, message):
    if not condition:
        raise AuditError(message)


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def without(value, keys):
    return {key: item for key, item in value.items() if key not in keys}


def one(records, kind):
    matches = [row["payload"] for row in records if row["type"] == kind]
    require(len(matches) == 1, f"expected one {kind} record")
    return copy.deepcopy(matches[0])


def normalize_message(message):
    result = without(message, {"id"})
    metadata = result.get("internal_chat_message_metadata_passthrough")
    if metadata is not None:
        # Identifiers and creation clocks do not change the message content.
        result["internal_chat_message_metadata_passthrough"] = without(
            metadata, {"turn_id", "create_time"}
        )
    return result


def inspect_session(path, row, cwd):
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    allowed = {"session_meta", "event_msg", "response_item", "world_state", "turn_context", "token_usage_record"}
    require(all(record.get("type") in allowed for record in records), "unexpected session record")
    meta = one(records, "session_meta")
    session_id = row["response"]["metadata"]["sessionId"]
    require(meta.get("id") == meta.get("session_id") == session_id, "session identity mismatch")
    require(meta.get("cli_version") == VERSION, "unsupported Codex CLI version")
    require(meta.get("cwd") == cwd, "session cwd mismatch")
    require(meta.get("runtime_workspace_roots") == [cwd], "session workspace roots mismatch")
    require(meta.get("model_provider") == "openai", "session model provider mismatch")
    require(meta.get("originator") == "codex_sdk_ts" and meta.get("source") == "exec", "unexpected session origin")
    require(isinstance(meta.get("base_instructions", {}).get("text"), str), "missing base instructions")
    normalized_meta = without(meta, {"id", "session_id", "timestamp"})
    normalized_meta["context_window"] = without(meta.get("context_window", {}), {"window_id"})

    context = one(records, "turn_context")
    require(context.get("cwd") == cwd and context.get("model") == MODEL, "turn cwd/model mismatch")
    require(context.get("approval_policy") == "never", "turn approval policy mismatch")
    require(context.get("sandbox_policy") == {"type": "read-only"}, "turn sandbox mismatch")
    context = without(context, {"turn_id", "root_turn_id"})
    world = one(records, "world_state")
    require(world.get("full") is True, "expected a full world state")
    agents = world["state"].pop("agents_md")
    require(isinstance(agents.get("text"), str) and agents["text"], "missing global AGENTS instructions")
    condition = row["response"]["metadata"]["repositoryInstructions"]
    require(set(agents) == ({"text", "directory"} if condition == "present" else {"text"}), "unexpected AGENTS fields")
    if condition == "present":
        require(agents["directory"] == cwd, "AGENTS directory mismatch")
    heading = "# AGENTS.md instructions" + (f" for {cwd}" if condition == "present" else "")
    wrapper = heading + "\n\n<INSTRUCTIONS>\n" + agents["text"] + "\n</INSTRUCTIONS>"

    items = [record["payload"] for record in records if record["type"] == "response_item"]
    require(all(item.get("type") in {"message", "reasoning"} for item in items), "tool or unexpected response item")
    messages = [item for item in items if item["type"] == "message"]
    roles = [message.get("role") for message in messages]
    developer_count = len(roles) - 3
    require(developer_count > 0 and roles == ["developer"] * developer_count + ["user", "user", "assistant"], "unexpected message/turn sequence")
    for message in messages[:-1]:
        require(all(part.get("type") == "input_text" and isinstance(part.get("text"), str) for part in message.get("content", [])), "unexpected input content")
    initial = messages[-3]
    require(len(initial["content"]) == 2 and initial["content"][0]["text"] == wrapper, "AGENTS wrapper mismatch")
    require(initial["content"][1]["text"].startswith("<environment_context>"), "missing environment context")
    prompt_message = messages[-2]
    require(len(prompt_message["content"]) == 1 and digest(prompt_message["content"][0]["text"]) == PROMPT_SHA256, "session prompt hash mismatch")
    prompt_index = next(index for index, item in enumerate(items) if item is prompt_message)
    final_index = len(items) - 1
    require(items[final_index] is messages[-1], "unexpected items after final answer")
    require(all(prompt_index < index < final_index for index, item in enumerate(items) if item["type"] == "reasoning"), "reasoning occurred before the frozen prompt")
    output = row["response"]["output"]
    assistant = messages[-1]
    require(assistant.get("phase") == "final_answer" and assistant.get("status") == "completed", "unexpected assistant response")
    require(all(part.get("type") == "output_text" for part in assistant.get("content", [])), "unexpected assistant content")
    require("".join(part["text"] for part in assistant["content"]) == output, "export/session output mismatch")
    normalized_messages = [normalize_message(message) for message in messages[:-1]]
    normalized_messages[-2]["content"][0]["text"] = "<validated AGENTS wrapper>"

    events = [record["payload"] for record in records if record["type"] == "event_msg"]
    reasoning_indexes = [index for index, event in enumerate(events) if event.get("type") == "agent_reasoning" or (event.get("type") == "item_completed" and event.get("item", {}).get("type") in {"Reasoning", "ReasoningMessage"})]
    user_indexes = [index for index, event in enumerate(events) if event.get("type") == "item_completed" and event.get("item", {}).get("type") == "UserMessage"]
    answer_indexes = [index for index, event in enumerate(events) if event.get("type") == "item_completed" and event.get("item", {}).get("type") == "AgentMessage"]
    require(len(user_indexes) == len(answer_indexes) == 1, "unexpected user/answer event count")
    require(all(user_indexes[0] < index < answer_indexes[0] for index in reasoning_indexes), "reasoning event outside model response")
    events = [event for index, event in enumerate(events) if index not in reasoning_indexes]
    event_types = [event.get("type") for event in events]
    require(event_types == ["task_started", "thread_settings_applied", "item_completed", "item_completed", "token_count", "task_complete"], "unexpected event sequence/tool activity")
    user_event, assistant_event = events[2]["item"], events[3]["item"]
    require(user_event.get("type") == "UserMessage" and user_event.get("content") == [{"type": "text", "text": prompt_message["content"][0]["text"], "text_elements": []}], "unexpected user event/tool activity")
    require(assistant_event.get("type") == "AgentMessage" and assistant_event.get("content") == [{"type": "Text", "text": output}], "unexpected assistant event/tool activity")
    require(events[-1].get("last_agent_message") == output, "completion output mismatch")
    # Compare settings themselves; only their envelope identifies a fresh thread.
    settings = without(events[1], {"thread_id"})
    start = without(events[0], {"turn_id", "root_turn_id", "started_at"})
    start["turn_attribution"] = without(start.get("turn_attribution", {}), {"turn_id", "root_turn_id"})
    return {
        "comparison": {"session_meta": normalized_meta, "turn_context": context,
                       "world_state": world, "messages": normalized_messages,
                       "thread_settings": settings, "task_started": start},
        "agents": agents["text"], "path": str(path), "outputSha256": digest(output),
    }


def verify_export(export_path, codex_home, sdk_package_path=SDK_PACKAGE):
    export = load_json(export_path)
    require(export.get("runtimeOptions", {}).get("cache") is False, "export must record cache=false")
    require(load_json(sdk_package_path).get("version") == VERSION, "unsupported installed Codex SDK version")
    frozen = (HERE.parent / "promptfoo-baseline" / "original-prompt.txt").read_bytes()
    require(hashlib.sha256(frozen).hexdigest() == PROMPT_SHA256, "frozen prompt file hash mismatch")
    providers = export["config"]["providers"]
    require(len(providers) == 2, "expected two configured providers")
    configs = {provider["config"]["repositoryInstructions"]: provider["config"] for provider in providers}
    require(set(configs) == {"present", "omitted"}, "expected both configured conditions")
    require(without(configs["present"], {"repositoryInstructions"}) == without(configs["omitted"], {"repositoryInstructions"}), "provider settings differ")
    cwd = configs["present"]["workingDirectory"]
    require(configs["present"].get("model") == MODEL, "provider model mismatch")
    repo_bytes = (Path(cwd) / "AGENTS.md").read_bytes()
    repo_text = repo_bytes.decode("utf-8")
    require(repo_text and SEPARATOR not in repo_text, "ambiguous or empty repository instructions")
    rows = export["results"]["results"]
    require(rows, "export has no samples")
    samples = {"present": [], "omitted": []}
    seen = set()
    reference = None
    for row in rows:
        response = row.get("response", {})
        require(not response.get("error") and isinstance(response.get("output"), str), "provider error or missing output")
        metadata = response["metadata"]
        condition = metadata.get("repositoryInstructions")
        require(condition in samples, "unknown sample condition")
        require(metadata.get("workingDirectory") == cwd and metadata.get("model") == MODEL, "sample cwd/model mismatch")
        require(metadata.get("promptSha256") == PROMPT_SHA256 and digest(row["prompt"]["raw"]) == PROMPT_SHA256, "export prompt hash mismatch")
        require(row["provider"]["id"] == f"probity-codex:{MODEL}:repository-{condition}", "provider identity mismatch")
        session_id = metadata.get("sessionId")
        require(isinstance(session_id, str) and str(uuid.UUID(session_id)) == session_id, "invalid session identity")
        require(session_id not in seen, "session reused across samples")
        seen.add(session_id)
        paths = list((Path(codex_home) / "sessions").rglob(f"*-{session_id}.jsonl"))
        require(len(paths) == 1, "session log missing or ambiguous")
        sample = inspect_session(paths[0], row, cwd)
        if reference is None:
            reference = sample["comparison"]
        for field, value in sample["comparison"].items():
            require(value == reference[field], f"logged {field} differs beyond repository instructions")
        samples[condition].append(sample)
    require(len(samples["present"]) == len(samples["omitted"]) > 0, "conditions require equal nonzero sample counts")
    global_text = samples["omitted"][0]["agents"]
    require(SEPARATOR not in global_text, "omitted condition still includes project documents")
    for sample in samples["omitted"]:
        require(sample["agents"] == global_text, "global AGENTS instructions changed")
    for sample in samples["present"]:
        require(sample["agents"] == global_text + SEPARATOR + repo_text, "repository/global AGENTS relationship mismatch")
    return {
        "status": "logged inputs differ only by validated repository instructions",
        "samplesPerCondition": len(samples["present"]), "promptSha256": PROMPT_SHA256,
        "repositoryAgentsSha256": hashlib.sha256(repo_bytes).hexdigest(),
        "repositoryAgentsCharacters": len(repo_text), "globalAgentsSha256": digest(global_text),
        "globalAgentsCharacters": len(global_text), "codexSdkVersion": VERSION,
        "codexCliVersion": VERSION,
        "sessions": {condition: [{"path": sample["path"], "outputSha256": sample["outputSha256"]} for sample in group] for condition, group in samples.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path)
    parser.add_argument("--codex-home", type=Path, default=Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))))
    args = parser.parse_args()
    try:
        summary = verify_export(args.export, args.codex_home)
    except (AuditError, OSError, ValueError, KeyError, TypeError) as error:
        # Exceptions contain field names/paths, never dumped instruction bodies.
        print(f"Context audit failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
