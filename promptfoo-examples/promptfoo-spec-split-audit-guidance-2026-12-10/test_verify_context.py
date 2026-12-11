"""Synthetic audit controls; no SDK execution or private session fixtures."""

import copy
import json
from pathlib import Path
import tempfile
import unittest
import uuid

from verify_context import AuditError, HERE, MODEL, PROMPT_SHA256, SEPARATOR, VERSION, verify_export


class VerifyContextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.home = self.root / "codex"
        self.cwd = str(self.root / "repository")
        Path(self.cwd).mkdir()
        self.repo = "# Repository guidance\nKeep one test per behavior.\n"
        (Path(self.cwd) / "AGENTS.md").write_text(self.repo)
        self.sdk = self.root / "sdk.json"
        self.sdk.write_text(json.dumps({"version": VERSION}))
        self.prompt = (HERE.parent / "promptfoo-baseline" / "original-prompt.txt").read_text()
        self.export = {
            "runtimeOptions": {"cache": False},
            "config": {"providers": [{"config": {"model": MODEL, "workingDirectory": self.cwd, "repositoryInstructions": condition}} for condition in ["present", "omitted"]]},
            "results": {"results": []},
        }
        self.logs = []
        self.add_sample("present")
        self.add_sample("omitted")

    def add_sample(self, condition):
        session_id, turn_id = str(uuid.uuid4()), str(uuid.uuid4())
        global_text = "Keep global instructions."
        agents = {"text": global_text + SEPARATOR + self.repo} if condition == "present" else {"text": global_text}
        if condition == "present":
            agents["directory"] = self.cwd
        wrapper = "# AGENTS.md instructions" + (f" for {self.cwd}" if condition == "present" else "") + "\n\n<INSTRUCTIONS>\n" + agents["text"] + "\n</INSTRUCTIONS>"
        output = '{"kind":"pass","reason":""}'
        row = {"provider": {"id": f"probity-codex:{MODEL}:repository-{condition}"}, "prompt": {"raw": self.prompt}, "response": {"output": output, "metadata": {"model": MODEL, "workingDirectory": self.cwd, "promptSha256": PROMPT_SHA256, "sessionId": session_id, "repositoryInstructions": condition}}}
        self.export["results"]["results"].append(row)

        def record(kind, payload):
            return {"timestamp": session_id, "type": kind, "payload": payload}

        def message(role, texts):
            return record("response_item", {"id": str(uuid.uuid4()), "type": "message", "role": role, "content": [{"type": "input_text", "text": text} for text in texts], "internal_chat_message_metadata_passthrough": {"turn_id": turn_id, "create_time": session_id, "content_item_kinds": ["instructions"]}})

        logs = [
            record("session_meta", {"id": session_id, "session_id": session_id, "timestamp": session_id, "cwd": self.cwd, "runtime_workspace_roots": [self.cwd], "cli_version": VERSION, "model_provider": "openai", "originator": "codex_sdk_ts", "source": "exec", "base_instructions": {"text": "base", "provenance": {}}, "context_window": {"window_id": str(uuid.uuid4())}}),
            record("event_msg", {"type": "task_started", "turn_id": turn_id, "root_turn_id": turn_id, "started_at": session_id, "turn_attribution": {"turn_id": turn_id, "root_turn_id": turn_id, "turn_trigger": "exec"}}),
            message("developer", ["<skills_instructions>same skills</skills_instructions>"]),
            message("user", [wrapper, f"<environment_context><cwd>{self.cwd}</cwd></environment_context>"]),
            record("world_state", {"full": True, "state": {"agents_md": agents, "host_skills": {"body": "same skills"}, "environments": {"cwd": self.cwd, "date": "2026-12-10"}}}),
            record("turn_context", {"turn_id": turn_id, "root_turn_id": turn_id, "cwd": self.cwd, "model": MODEL, "effort": "medium", "approval_policy": "never", "sandbox_policy": {"type": "read-only"}}),
            record("event_msg", {"type": "thread_settings_applied", "thread_id": session_id, "thread_settings": {"cwd": self.cwd, "reasoning_effort": "medium"}}),
            message("user", [self.prompt]),
            record("event_msg", {"type": "item_completed", "item": {"type": "UserMessage", "content": [{"type": "text", "text": self.prompt, "text_elements": []}]}}),
            record("event_msg", {"type": "item_completed", "item": {"type": "AgentMessage", "content": [{"type": "Text", "text": output}]}}),
            record("response_item", {"id": str(uuid.uuid4()), "type": "message", "role": "assistant", "phase": "final_answer", "status": "completed", "content": [{"type": "output_text", "text": output, "annotations": [], "logprobs": []}]}),
            record("token_usage_record", {"input_tokens": 10}),
            record("event_msg", {"type": "token_count", "usage": {"input_tokens": 10}}),
            record("event_msg", {"type": "task_complete", "last_agent_message": output}),
        ]
        path = self.home / "sessions/2026/12/10" / f"rollout-test-{session_id}.jsonl"
        self.logs.append((path, logs))

    def audit(self):
        for path, logs in self.logs:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("\n".join(json.dumps(record) for record in logs) + "\n")
        path = self.root / "export.json"
        path.write_text(json.dumps(self.export))
        return verify_export(path, self.home, self.sdk)

    def payload(self, index, kind):
        return next(record["payload"] for record in self.logs[index][1] if record["type"] == kind)

    def test_accepts_only_repository_difference_and_ephemeral_changes(self):
        result = self.audit()
        self.assertEqual(result["samplesPerCondition"], 1)
        self.assertEqual(result["globalAgentsCharacters"], len("Keep global instructions."))
        self.assertNotIn(self.repo, json.dumps(result))

    def test_accepts_multiple_fresh_samples_per_condition(self):
        self.add_sample("omitted")
        self.add_sample("present")
        self.assertEqual(self.audit()["samplesPerCondition"], 2)

    def test_accepts_post_prompt_generated_reasoning_and_different_verdict(self):
        logs = self.logs[1][1]
        logs.insert(9, {"type": "response_item", "payload": {"type": "reasoning", "summary": [{"text": "model thought"}]}})
        logs.insert(10, {"type": "event_msg", "payload": {"type": "agent_reasoning", "text": "model thought"}})
        output = '{"kind":"violation","reason":"model decision"}'
        self.export["results"]["results"][1]["response"]["output"] = output
        for record in logs:
            payload = record["payload"]
            if record["type"] == "response_item" and payload.get("role") == "assistant":
                payload["content"][0]["text"] = output
            if record["type"] == "event_msg" and payload.get("item", {}).get("type") == "AgentMessage":
                payload["item"]["content"][0]["text"] = output
            if record["type"] == "event_msg" and payload.get("type") == "task_complete":
                payload["last_agent_message"] = output
        self.audit()

    def test_rejects_reasoning_before_prompt(self):
        self.logs[1][1].insert(2, {"type": "response_item", "payload": {"type": "reasoning", "summary": []}})
        with self.assertRaisesRegex(AuditError, "reasoning occurred before"):
            self.audit()

    def test_rejects_extra_user_message(self):
        self.logs[1][1].insert(8, copy.deepcopy(self.logs[1][1][7]))
        with self.assertRaisesRegex(AuditError, "message/turn sequence"):
            self.audit()

    def test_rejects_tool_event_even_without_response_item(self):
        self.logs[1][1].insert(9, {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "CommandExecution", "command": "pwd"}}})
        with self.assertRaisesRegex(AuditError, "tool activity"):
            self.audit()

    def test_rejects_metadata_prompt_claim_or_cli_version(self):
        metadata = self.export["results"]["results"][1]["response"]["metadata"]
        metadata["promptSha256"] = "incorrect"
        with self.assertRaisesRegex(AuditError, "prompt hash"):
            self.audit()
        metadata["promptSha256"] = PROMPT_SHA256
        self.payload(1, "session_meta")["cli_version"] = "0.164.0"
        with self.assertRaisesRegex(AuditError, "CLI version"):
            self.audit()

    def test_rejects_changed_skills(self):
        self.payload(1, "world_state")["state"]["host_skills"]["body"] += " changed"
        with self.assertRaisesRegex(AuditError, "world_state"):
            self.audit()

    def test_rejects_changed_developer_catalog(self):
        self.payload(1, "response_item")["content"][0]["text"] += " changed"
        with self.assertRaisesRegex(AuditError, "messages"):
            self.audit()

    def test_rejects_changed_environment(self):
        initial = [row for row in self.logs[1][1] if row["type"] == "response_item"][1]
        initial["payload"]["content"][1]["text"] += " changed"
        with self.assertRaisesRegex(AuditError, "messages"):
            self.audit()

    def test_rejects_changed_global_agents_even_with_valid_wrapper(self):
        world = self.payload(1, "world_state")
        world["state"]["agents_md"]["text"] += " changed"
        initial = [row for row in self.logs[1][1] if row["type"] == "response_item"][1]
        initial["payload"]["content"][0]["text"] = initial["payload"]["content"][0]["text"].replace("Keep global instructions.", "Keep global instructions. changed")
        with self.assertRaisesRegex(AuditError, "relationship"):
            self.audit()

    def test_rejects_repository_file_changed_after_run(self):
        (Path(self.cwd) / "AGENTS.md").write_text(self.repo + "changed")
        with self.assertRaisesRegex(AuditError, "relationship"):
            self.audit()

    def test_rejects_changed_prompt(self):
        self.export["results"]["results"][1]["prompt"]["raw"] += "\n"
        with self.assertRaisesRegex(AuditError, "prompt hash"):
            self.audit()

    def test_rejects_changed_session_prompt(self):
        user = [row for row in self.logs[1][1] if row["type"] == "response_item"][-2]
        user["payload"]["content"][0]["text"] += "\n"
        with self.assertRaisesRegex(AuditError, "session prompt hash"):
            self.audit()

    def test_rejects_changed_cwd_and_settings(self):
        for key, value in [("cwd", "/different"), ("effort", "high"), ("approval_policy", "on-request")]:
            with self.subTest(key=key):
                context = self.payload(1, "turn_context")
                original = copy.deepcopy(context)
                context[key] = value
                with self.assertRaises(AuditError):
                    self.audit()
                context.clear()
                context.update(original)

    def test_rejects_tools_and_extra_messages(self):
        self.logs[1][1].insert(8, {"type": "response_item", "payload": {"type": "function_call", "name": "shell"}})
        with self.assertRaisesRegex(AuditError, "tool"):
            self.audit()

    def test_rejects_unknown_records(self):
        self.logs[1][1].append({"type": "unknown_input", "payload": {}})
        with self.assertRaisesRegex(AuditError, "unexpected session record"):
            self.audit()

    def test_rejects_reused_sessions(self):
        self.export["results"]["results"].append(copy.deepcopy(self.export["results"]["results"][0]))
        with self.assertRaisesRegex(AuditError, "reused"):
            self.audit()

    def test_rejects_unbalanced_conditions(self):
        self.add_sample("present")
        with self.assertRaisesRegex(AuditError, "equal nonzero"):
            self.audit()

    def test_rejects_cache_or_sdk_version_change(self):
        self.export["runtimeOptions"]["cache"] = True
        with self.assertRaisesRegex(AuditError, "cache=false"):
            self.audit()
        self.export["runtimeOptions"]["cache"] = False
        self.sdk.write_text(json.dumps({"version": "0.164.0"}))
        with self.assertRaisesRegex(AuditError, "SDK version"):
            self.audit()


if __name__ == "__main__":
    unittest.main()
