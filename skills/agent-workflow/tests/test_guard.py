"""Tests for hooks/workflow_guard.py: rules R1-R4, payload/output formats, modes, fail-open, isolation.

The guard is exercised in-process (``evaluate`` / ``render_output`` / ``main``) and through ``subprocess``
(the way Copilot runs it). Every repository lives in a temporary directory; nothing is written inside the project.
"""
from __future__ import annotations

import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

SKILL = Path(__file__).resolve().parents[1]
GUARD = SKILL / "hooks" / "workflow_guard.py"

_spec = importlib.util.spec_from_file_location("workflow_guard", str(GUARD))
wg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(wg)

_SCRATCH = None  # neutral working directory for the guard subprocesses (never the project)


def setUpModule():
    global _SCRATCH
    _SCRATCH = tempfile.TemporaryDirectory()


def tearDownModule():
    _SCRATCH.cleanup()


def make_dir_link(link, target):
    """Directory symlink, or a junction on Windows without symlink privilege. False when neither is possible."""
    try:
        os.symlink(str(target), str(link), target_is_directory=True)
        return True
    except (OSError, NotImplementedError, AttributeError):
        pass
    if os.name == "nt":
        proc = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return proc.returncode == 0
    return False


def patch_text(*operations):
    return "*** Begin Patch\n" + "\n".join(operations) + "\n*** End Patch"


ADD_SRC = "*** Add File: {}\n+new"
UPDATE = "*** Update File: {}\n@@\n-old\n+new"
DELETE = "*** Delete File: {}"


class GuardCase(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(os.path.realpath(tmp.name))
        self.root = self.base / "my repo"  # a space on purpose
        (self.root / ".git").mkdir(parents=True)
        self.put("src/a.py", "a = 1\n")
        self.put("README.md", "readme\n")
        self.put("WORKFLOW_HANDOFFS/t1/plan.r1.json", "{}")
        self.put("WORKFLOW_HANDOFFS/t1/HANDOFF.md", "resume\n")

    # -- fixtures ---------------------------------------------------------------------------------
    def put(self, rel, text="x"):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def marker(self, task="t1", step="S1", allowed=("src/",), started="2026-01-01T00:00:00Z", **extra):
        data = {
            "schema": 1, "task_id": task, "plan_path": "WORKFLOW_HANDOFFS/%s/plan.r1.json" % task, "plan_sha256": "0" * 64,
            "step_id": step, "allowed_paths": list(allowed), "started_at": started, "baseline": {"git": False, "files": {}},
        }
        data.update(extra)
        return self.put("WORKFLOW_HANDOFFS/%s/.active-step.json" % task, json.dumps(data))

    def state(self):
        path = self.root / ".agent-workflow" / "hook-state.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def snapshot(self):
        """Every file/dir outside ``.agent-workflow`` (files with size and mtime): must not change."""
        found = {}
        for path in sorted(self.base.rglob("*")):
            rel = path.relative_to(self.base).as_posix()
            if ".agent-workflow" in rel.split("/"):
                continue
            if path.is_dir():
                found[rel] = None
            else:
                stat = path.stat()
                found[rel] = (stat.st_size, stat.st_mtime_ns)
        return found

    # -- evaluate helpers --------------------------------------------------------------------------
    def pre(self, tool, args, role, style="cli", mode="enforce"):
        if style == "cli":
            payload = {"sessionId": "s", "timestamp": 1, "cwd": str(self.root), "toolName": tool, "toolArgs": args}
            event = "preToolUse"
        else:
            payload = {"hook_event_name": "PreToolUse", "session_id": "s", "timestamp": "2026-01-01T00:00:00Z",
                       "cwd": str(self.root), "tool_name": tool, "tool_input": args}
            event = "PreToolUse"
        return wg.evaluate(payload, event, role, self.root, mode)

    def stop(self, role="executor", event="agentStop", mode="enforce"):
        payload = {"cwd": str(self.root), "stop_hook_active": False}
        return wg.evaluate(payload, event, role, self.root, mode)

    def assertAllowed(self, result):
        self.assertEqual(result["decision"], "allow", result)

    def assertDenied(self, result, rule, *fragments):
        self.assertEqual(result["decision"], "deny", result)
        self.assertEqual(result["rule"], rule, result)
        for fragment in fragments:
            self.assertIn(fragment, result["reason"])

    # -- subprocess helper -----------------------------------------------------------------------------
    def run_guard(self, payload=None, event="preToolUse", role=None, root="auto", env=None, raw=None, extra=()):
        command = [sys.executable, str(GUARD)]
        if event is not None:
            command += ["--event", event]
        if role:
            command += ["--role", role]
        if root == "auto":
            root = self.root
        if root:
            command += ["--root", str(root)]
        command += list(extra)
        environment = dict(os.environ)
        environment["PYTHONDONTWRITEBYTECODE"] = "1"
        environment.pop("WF_GUARD_MODE", None)
        environment.update(env or {})
        data = raw if raw is not None else json.dumps(payload if payload is not None else {}).encode("utf-8")
        return subprocess.run(command, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              env=environment, cwd=_SCRATCH.name, timeout=120)

    def guard_json(self, proc):
        self.assertEqual(proc.returncode, 0, proc.stderr)
        text = proc.stdout.decode("utf-8")
        self.assertTrue(text.endswith("\n"), text)
        self.assertEqual(text.count("\n"), 1, "exactly one JSON line expected: %r" % text)
        return json.loads(text)


# ================================================================================ output formats

class OutputFormats(unittest.TestCase):
    DENY = {"decision": "deny", "reason": "R1: nope", "rule": "R1"}
    BLOCK = {"decision": "block", "reason": "step S1 is still active", "rule": "R4"}
    ALLOW = {"decision": "allow", "reason": "", "rule": ""}

    def test_camel_case_pre_tool_use_deny_is_the_cli_shape(self):
        out = wg.render_output(self.DENY, "preToolUse", {"toolName": "bash"})
        self.assertEqual(out, {"permissionDecision": "deny", "permissionDecisionReason": "R1: nope"})

    def test_pascal_case_pre_tool_use_deny_adds_the_hook_specific_wrapper(self):
        out = wg.render_output(self.DENY, "PreToolUse", {"hook_event_name": "PreToolUse"})
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertEqual(out["permissionDecisionReason"], "R1: nope")
        self.assertEqual(out["hookSpecificOutput"], {
            "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "R1: nope"})

    def test_snake_case_payload_selects_the_vscode_style_even_for_a_camel_case_event(self):
        out = wg.render_output(self.DENY, "preToolUse", {"hook_event_name": "PreToolUse"})
        self.assertIn("hookSpecificOutput", out)

    def test_agent_stop_block_shapes(self):
        self.assertEqual(wg.render_output(self.BLOCK, "agentStop", {}),
                         {"decision": "block", "reason": "step S1 is still active"})
        out = wg.render_output(self.BLOCK, "Stop", {"hook_event_name": "Stop"})
        self.assertEqual((out["decision"], out["reason"]), ("block", "step S1 is still active"))
        self.assertEqual(out["hookSpecificOutput"], {"hookEventName": "Stop", "decision": "block", "reason": "step S1 is still active"})

    def test_subagent_stop_uses_the_top_level_fields_only(self):
        out = wg.render_output(self.BLOCK, "SubagentStop", {"hook_event_name": "SubagentStop"})
        self.assertEqual(out, {"decision": "block", "reason": "step S1 is still active"})

    def test_no_opinion_is_an_empty_object_and_never_an_approval(self):
        for event in ("preToolUse", "PreToolUse", "agentStop", "Stop"):
            self.assertEqual(wg.render_output(self.ALLOW, event, {}), {}, event)
        warned = {"decision": "allow", "reason": "WARN: x", "rule": "R1"}
        self.assertEqual(wg.render_output(warned, "preToolUse", {}), {})
        self.assertEqual(wg.render_output(self.DENY, "agentStop", {}), {})  # a deny means nothing for a stop hook
        self.assertEqual(wg.render_output(self.BLOCK, "preToolUse", {}), {})
        self.assertEqual(wg.render_output(self.DENY, "unknownEvent", {}), {})


# ================================================================================ R1

SHELL_TOOLS = ("bash", "powershell", "run_in_terminal", "execute", "runCommands", "Bash", "execute/runInTerminal", "write_bash")

R1_DENIED = [
    ("python skills/agent-workflow/wf.py approve plan.r1.json", "wf approve"),
    ("python .github/skills/agent-workflow/wf.py approve x", "wf approve"),
    ('python3 "D:\\my repo\\skills\\agent-workflow\\wf.py" approve x', "wf approve"),
    ("& 'C:\\my repo\\skills\\agent-workflow\\wf.py' approve x", "wf approve"),
    ("python './skills/agent-workflow/wf.py'   approve   x", "wf approve"),
    ("wf approve x", "wf approve"),
    ("cd proj && python wf.py approve x", "wf approve"),
    ("echo ok; python wf.py approve x", "wf approve"),
    ("python wf.py status | python wf.py approve x", "wf approve"),
    ("$(python wf.py approve x)", "wf approve"),
    ('bash -c "python wf.py approve x"', "wf approve"),
    ("pwsh -NoProfile -Command \"python wf.py approve x\"", "wf approve"),
    ("cmd /c python wf.py approve x", "wf approve"),
    ("py -3 wf.py approve x", "wf approve"),
    ("python -m wf approve x", "wf approve"),
    ("python wf.py adopt --apply", "wf adopt --apply"),
    ("python wf.py upgrade --apply", "wf upgrade --apply"),
    ("python wf.py rollback --apply", "wf rollback --apply"),
    ("python wf.py uninstall --apply --force", "wf uninstall --apply"),
    ("python wf.py upgrade --on-conflict keep --apply", "wf upgrade --apply"),
    ("python wf.py upgrade --app", "wf upgrade --apply"),
    ("python wf.py adopt --apply=true", "wf adopt --apply"),
    ("python wf.py hooks install", "wf hooks install"),
    ("python wf.py hooks install --apply", "wf hooks install"),
    ("python .github/skills/agent-workflow/wf.py hooks --help install", "wf hooks install"),
]

R1_ALLOWED = [
    "python wf.py adopt", "python wf.py adopt --dry-run", "python wf.py upgrade", "python wf.py rollback", "python wf.py uninstall",
    "python wf.py detect", "python wf.py status", "python wf.py hooks status", "python wf.py new plan x",
    "python wf.py step start plan.json S1", "python wf.py step finish", "python wf.py validate plan.json",
    "python wf.py render-agents --harness copilot --out out", "python wf.py approve-notes", "python wf.py doctor --apply-nothing",
    "echo approve the plan", "git commit -m 'docs: mention wf approve'", "python -m unittest", "ls -la",
    "python myapprove.py approve", "python wf.py adopt && python other.py --apply", "",
]


class R1HumanOnly(GuardCase):
    def test_human_only_commands_are_denied_for_every_role_and_shell_tool(self):
        for role in ("any", "authoring", "executor"):
            for tool in SHELL_TOOLS:
                for command, label in R1_DENIED:
                    with self.subTest(role=role, tool=tool, command=command):
                        result = self.pre(tool, {"command": command, "description": "x"}, role)
                        self.assertDenied(result, "R1", "`%s`" % label, "human-only", "own terminal")

    def test_everything_else_is_not_an_opinion(self):
        for role in ("any", "authoring", "executor"):
            for command in R1_ALLOWED:
                with self.subTest(role=role, command=command):
                    self.assertAllowed(self.pre("bash", {"command": command}, role))

    def test_matching_helper_directly(self):
        for command, label in R1_DENIED:
            self.assertEqual(wg.human_only_operation(command), label, command)
        for command in R1_ALLOWED:
            self.assertIsNone(wg.human_only_operation(command), command)
        self.assertIsNone(wg.human_only_operation(None))

    def test_only_shell_tools_are_scanned(self):
        text = "python wf.py approve x"
        for tool, args in (("view", {"path": text}), ("create", {"path": "WORKFLOW_HANDOFFS/t2/n.md", "file_text": text}),
                           ("grep", {"pattern": text}), ("web_fetch", {"url": "https://example.com/" + text}),
                           ("task", {"prompt": text})):
            self.assertAllowed(self.pre(tool, args, "any"))
            self.assertAllowed(self.pre(tool, args, "authoring"))

    def test_command_text_is_found_under_any_argument_shape(self):
        approve = "python wf.py approve x"
        shapes = (
            approve,  # raw string arguments
            {"command": approve},
            {"cmd": approve},
            {"commandLine": approve},
            {"script": approve},
            {"input": approve + "\n"},  # write_bash style
            {"command": "python", "args": ["wf.py", "approve", "x"]},
            {"command": ["python", "wf.py", "approve", "x"]},
            {"commands": ["echo hi", approve]},
            {"something_unknown": approve},  # unknown schema: every string counts
            {"command": "echo hi", "input": approve},
        )
        for shape in shapes:
            with self.subTest(shape=shape):
                self.assertDenied(self.pre("bash", shape, "any"), "R1")
                self.assertDenied(self.pre("Bash", shape, "any", style="vscode"), "R1")

    def test_description_text_alone_is_not_a_command_when_a_command_key_exists(self):
        args = {"command": "python wf.py status", "description": "later a human runs wf.py approve x"}
        self.assertAllowed(self.pre("bash", args, "any"))

    def test_json_string_arguments_are_parsed(self):
        args = json.dumps({"command": "python wf.py approve x"})
        self.assertDenied(self.pre("bash", args, "any"), "R1")

    def test_r1_has_no_effect_without_a_tool_name_or_with_garbage_arguments(self):
        for payload in ({}, {"toolName": ""}, {"toolName": "bash"}, {"toolName": "bash", "toolArgs": 12}, {"toolName": 5}):
            self.assertAllowed(wg.evaluate(payload, "preToolUse", "any", self.root))


# ================================================================================ payload formats

class PayloadFormats(GuardCase):
    def test_both_documented_payload_styles_reach_the_same_decision(self):
        approve = {"command": "python wf.py approve x"}
        self.assertDenied(self.pre("bash", approve, "any", style="cli"), "R1")
        self.assertDenied(self.pre("Bash", approve, "any", style="vscode"), "R1")
        create = {"path": "src/new.py", "file_text": "x"}
        self.assertDenied(self.pre("create", create, "authoring", style="cli"), "R2")
        self.assertDenied(self.pre("Write", {"file_path": "src/new.py", "content": "x"}, "authoring", style="vscode"), "R2")
        self.assertAllowed(self.pre("Write", {"file_path": "WORKFLOW_HANDOFFS/t2/brief.json", "content": "x"}, "authoring", style="vscode"))

    def test_claude_style_tool_names_are_covered(self):
        for tool in ("Write", "Edit", "MultiEdit", "NotebookEdit"):
            self.assertDenied(self.pre(tool, {"file_path": "src/a.py"}, "authoring", style="vscode"), "R2")
        for tool in ("Read", "Grep", "Glob", "WebFetch"):
            self.assertAllowed(self.pre(tool, {"file_path": "src/a.py"}, "authoring", style="vscode"))
        self.assertAllowed(self.pre("TodoWrite", {"todos": [{"content": "x", "status": "pending"}]}, "authoring", style="vscode"))

    def test_tool_args_given_as_json_text_or_alternative_keys(self):
        args = json.dumps({"path": "src/a.py", "old_str": "a", "new_str": "b"})
        self.assertDenied(self.pre("edit", args, "authoring"), "R2")
        for key in ("toolArgs", "tool_args", "tool_input", "toolInput", "arguments", "args", "input"):
            payload = {"cwd": str(self.root), "toolName": "edit", key: {"path": "src/a.py"}}
            self.assertDenied(wg.evaluate(payload, "preToolUse", "authoring", self.root), "R2")
        for key in ("toolName", "tool_name", "tool", "name"):
            payload = {"cwd": str(self.root), key: "edit", "toolArgs": {"path": "src/a.py"}}
            self.assertDenied(wg.evaluate(payload, "preToolUse", "authoring", self.root), "R2")

    def test_unknown_events_and_non_dict_payloads_are_ignored(self):
        self.assertAllowed(wg.evaluate({"toolName": "edit"}, "postToolUse", "authoring", self.root))
        self.assertAllowed(wg.evaluate({"toolName": "edit", "toolArgs": {"path": "src/a.py"}}, "", "authoring", self.root))
        self.assertAllowed(wg.evaluate([1, 2], "preToolUse", "authoring", self.root))
        self.assertAllowed(wg.evaluate("x", "preToolUse", "authoring", self.root))


# ================================================================================ R2

class AuthoringRule(GuardCase):
    def test_new_files_under_a_task_directory_are_allowed(self):
        for tool, args in (
            ("create", {"path": "WORKFLOW_HANDOFFS/t1/prompt.r1.json", "file_text": "{}"}),
            ("create", {"path": "WORKFLOW_HANDOFFS/brand-new/brief.r1.json", "file_text": "{}"}),
            ("create", {"path": "WORKFLOW_HANDOFFS/t1/sub/dir/evidence.txt", "file_text": "x"}),
            ("create_file", {"filePath": "WORKFLOW_HANDOFFS/t1/plan.r2.json", "content": "{}"}),
            ("Write", {"file_path": "WORKFLOW_HANDOFFS/t1/note.md", "content": "x"}),
        ):
            with self.subTest(tool=tool, args=args):
                self.assertAllowed(self.pre(tool, args, "authoring"))

    def test_existing_artifacts_outside_files_and_state_are_denied(self):
        cases = (
            ("create", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json", "file_text": "{}"}, "already exists"),
            ("edit", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json", "old_str": "{}", "new_str": "[]"}, "already exists"),
            ("create", {"path": "src/new.py", "file_text": "x"}, "outside WORKFLOW_HANDOFFS"),
            ("edit", {"path": "src/a.py", "old_str": "1", "new_str": "2"}, "outside WORKFLOW_HANDOFFS"),
            ("create", {"path": "README.md", "file_text": "x"}, "outside WORKFLOW_HANDOFFS"),
            ("create", {"path": ".agent-workflow/install.json", "file_text": "{}"}, ".agent-workflow"),
            ("create", {"path": ".agent-workflow/hook-state.json", "file_text": "{}"}, ".agent-workflow"),
            ("create", {"path": "WORKFLOW_HANDOFFS/loose.json", "file_text": "{}"}, "task directory"),
            ("create", {"path": "WORKFLOW_HANDOFFS/t1/.active-step.json", "file_text": "{}"}, "active-step marker"),
            ("delete_file", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json"}, "deleting or moving"),
            ("delete_file", {"path": "WORKFLOW_HANDOFFS/t1/new.json"}, "deleting or moving"),
            ("move_file", {"source": "WORKFLOW_HANDOFFS/t1/plan.r1.json", "destination": "WORKFLOW_HANDOFFS/t1/p.json"}, "deleting or moving"),
            ("rename_file", {"path": "src/a.py", "newPath": "src/b.py"}, "outside WORKFLOW_HANDOFFS"),
        )
        for tool, args, fragment in cases:
            with self.subTest(tool=tool, args=args):
                self.assertDenied(self.pre(tool, args, "authoring"), "R2", fragment)

    def test_handoff_summary_may_be_overwritten_but_not_deleted(self):
        self.assertAllowed(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md", "old_str": "a", "new_str": "b"}, "authoring"))
        self.assertAllowed(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md", "file_text": "x"}, "authoring"))
        self.assertDenied(self.pre("delete_file", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md"}, "authoring"), "R2")
        self.assertDenied(self.pre("create", {"path": "docs/HANDOFF.md", "file_text": "x"}, "authoring"), "R2")

    def test_read_only_tools_are_never_blocked(self):
        for tool in ("view", "read_file", "grep", "grep_search", "glob", "file_search", "semantic_search", "list_dir",
                     "web_fetch", "get_errors", "Read", "task", "ask_user", "sql", "lsp"):
            for path in ("src/a.py", "../outside.txt", "/etc/passwd", ".agent-workflow/install.json"):
                with self.subTest(tool=tool, path=path):
                    self.assertAllowed(self.pre(tool, {"path": path, "filePath": path, "pattern": "x"}, "authoring"))
        self.assertAllowed(self.pre("str_replace_editor", {"command": "view", "path": "src/a.py"}, "authoring"))
        self.assertDenied(self.pre("str_replace_editor", {"command": "str_replace", "path": "src/a.py"}, "authoring"), "R2")

    def test_mutating_tool_without_a_path_is_not_a_file_mutation(self):
        for tool, args in (("create_issue", {"title": "t"}), ("update_todo", {"todos": []}), ("mcp_x_update_issue", {"id": 1})):
            self.assertAllowed(self.pre(tool, args, "authoring"))

    def test_path_forms(self):
        handoff = self.root / "WORKFLOW_HANDOFFS" / "t2" / "brief.json"
        allowed = (
            str(handoff),  # absolute
            "WORKFLOW_HANDOFFS/t2/brief.json",
            "./WORKFLOW_HANDOFFS/t2/brief.json",
            "WORKFLOW_HANDOFFS\\t2\\brief.json",  # Windows separators
            "src/../WORKFLOW_HANDOFFS/t2/brief.json",
            str(self.root / "src" / ".." / "WORKFLOW_HANDOFFS" / "t2" / "brief.json"),
            "WORKFLOW_HANDOFFS//t2///brief.json",
            "  WORKFLOW_HANDOFFS/t2/brief.json  ",
            '"WORKFLOW_HANDOFFS/t2/brief.json"',
            "file://" + urllib.parse.quote(handoff.as_posix() if os.name != "nt" else "/" + handoff.as_posix()),
        )
        for path in allowed:
            with self.subTest(path=path):
                self.assertAllowed(self.pre("create", {"path": path, "file_text": "x"}, "authoring"))
        denied = (
            "WORKFLOW_HANDOFFS/t2/../../src/x.py",
            "WORKFLOW_HANDOFFS/../src/x.py",
            "../brief.json",
            "../my repo2/WORKFLOW_HANDOFFS/t2/brief.json",
            str(self.base / "WORKFLOW_HANDOFFS" / "t2" / "brief.json"),  # a sibling of the repository
            str(self.root.parent),
            str(self.root),
            ".",
            "~/brief.json",
            "src/./x.py",
        )
        for path in denied:
            with self.subTest(path=path):
                self.assertDenied(self.pre("create", {"path": path, "file_text": "x"}, "authoring"), "R2")

    def test_path_argument_variants_and_nested_structures(self):
        cases = (
            {"filePath": "src/x.py"}, {"file_path": "src/x.py"}, {"filepath": "src/x.py"}, {"file": "src/x.py"},
            {"files": ["WORKFLOW_HANDOFFS/t2/ok.json", "src/x.py"]}, {"paths": ["src/x.py"]}, {"target": "src/x.py"},
            {"files": [{"path": "src/x.py", "content": "x"}]}, {"edits": [{"filePath": "src/x.py"}]},
            {"replacements": [{"filePath": "WORKFLOW_HANDOFFS/t2/ok.json"}, {"filePath": "src/x.py"}]},
            {"files": {"src/x.py": "content"}},
        )
        for args in cases:
            with self.subTest(args=args):
                self.assertDenied(self.pre("multi_edit", args, "authoring"), "R2")
        self.assertAllowed(self.pre("multi_edit", {"files": ["WORKFLOW_HANDOFFS/t2/a.json", "WORKFLOW_HANDOFFS/t2/b.json"]}, "authoring"))
        # objects under a path-like key are objects, not path -> content maps
        self.assertAllowed(self.pre("multi_edit", {"files": [{"path": "WORKFLOW_HANDOFFS/t2/a.json", "content": "x"}]}, "authoring"))
        self.assertAllowed(self.pre("multi_edit", {"files": {"WORKFLOW_HANDOFFS/t2/a.json": "x"}}, "authoring"))
        self.assertAllowed(self.pre("multi_edit", {"files": {"content": "x", "mode": "w"}}, "authoring"))
        self.assertAllowed(self.pre("multi_edit", {"files": [{"content": "x"}], "target": "WORKFLOW_HANDOFFS/t2/a.json"}, "authoring"))

    def test_file_content_is_never_mistaken_for_a_path(self):
        args = {"path": "WORKFLOW_HANDOFFS/t2/doc.md", "file_text": "target: src/x.py\nfile: src/y.py\n" + patch_text(ADD_SRC.format("src/z.py"))}
        self.assertAllowed(self.pre("create", args, "authoring"))
        args = {"path": "WORKFLOW_HANDOFFS/t2/doc.md", "content": patch_text(DELETE.format("src/a.py"))}
        self.assertAllowed(self.pre("Write", {"file_path": args["path"], "content": args["content"]}, "authoring", style="vscode"))

    def test_apply_patch_headers(self):
        new = "WORKFLOW_HANDOFFS/t2/new.md"
        allowed = (
            patch_text(ADD_SRC.format(new)),
            patch_text(ADD_SRC.format(new), ADD_SRC.format("WORKFLOW_HANDOFFS/t2/other.md")),
            patch_text(UPDATE.format("WORKFLOW_HANDOFFS/t1/HANDOFF.md")),
        )
        for text in allowed:
            for shape in (text, {"input": text, "explanation": "x"}, {"patch": text}):
                with self.subTest(text=text, shape=type(shape).__name__):
                    self.assertAllowed(self.pre("apply_patch", shape, "authoring"))
        denied = (
            patch_text(UPDATE.format("src/a.py")),
            patch_text(ADD_SRC.format("src/new.py")),
            patch_text(DELETE.format("WORKFLOW_HANDOFFS/t1/plan.r1.json")),
            patch_text(ADD_SRC.format("WORKFLOW_HANDOFFS/t1/plan.r1.json")),
            patch_text(ADD_SRC.format(new), UPDATE.format("README.md")),
            patch_text("*** Update File: WORKFLOW_HANDOFFS/t1/plan.r1.json\n*** Move to: WORKFLOW_HANDOFFS/t1/moved.json\n@@\n-a\n+b"),
            patch_text(ADD_SRC.format("../escape.md")),
        )
        for text in denied:
            for shape in (text, {"input": text}):
                with self.subTest(text=text, shape=type(shape).__name__):
                    self.assertDenied(self.pre("apply_patch", shape, "authoring"), "R2")
        # Claude-style name and a free-form tool name: the patch signature is enough
        self.assertDenied(self.pre("Edit", {"input": patch_text(UPDATE.format("src/a.py"))}, "authoring", style="vscode"), "R2")
        self.assertDenied(self.pre("Edit", patch_text(UPDATE.format("src/a.py")), "authoring", style="vscode"), "R2")

    def test_unified_diff_headers(self):
        modify = "--- a/src/a.py\n+++ b/src/a.py\n@@ -1 +1 @@\n-a\n+b\n"
        create = "--- /dev/null\n+++ b/WORKFLOW_HANDOFFS/t2/new.json\n@@ -0,0 +1 @@\n+{}\n"
        remove = "--- a/WORKFLOW_HANDOFFS/t1/plan.r1.json\n+++ /dev/null\n@@ -1 +0,0 @@\n-{}\n"
        rename = "--- a/WORKFLOW_HANDOFFS/t1/plan.r1.json\n+++ b/WORKFLOW_HANDOFFS/t1/plan.r9.json\n@@ -1 +1 @@\n-{}\n+[]\n"
        for tool in ("apply_diff", "patch", "git_apply_patch"):
            self.assertDenied(self.pre(tool, {"diff": modify}, "authoring"), "R2")
            self.assertDenied(self.pre(tool, {"diff": remove}, "authoring"), "R2")
            self.assertDenied(self.pre(tool, {"diff": rename}, "authoring"), "R2")
            self.assertAllowed(self.pre(tool, {"diff": create}, "authoring"))
        self.assertDenied(self.pre("apply_patch", modify, "authoring"), "R2")

    def test_symlink_escape_is_denied(self):
        outside = self.base / "outside"
        outside.mkdir()
        link = self.root / "WORKFLOW_HANDOFFS" / "t3"
        if not make_dir_link(link, outside):
            self.skipTest("neither symlinks nor junctions are available")
        self.assertDenied(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t3/x.json", "file_text": "x"}, "authoring"), "R2", "outside the repository")
        self.marker("t1", "S1", ["WORKFLOW_HANDOFFS/t3/", "src/"])
        self.assertDenied(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t3/x.json", "file_text": "x"}, "executor"), "R3", "outside the repository")
        self.assertFalse(any(outside.iterdir()))

    def test_roles_other_than_restricted_ones_have_no_file_rules(self):
        for role in ("any", "", None, "unknown-role"):
            self.assertAllowed(self.pre("create", {"path": "src/new.py", "file_text": "x"}, role))
            self.assertAllowed(self.pre("edit", {"path": "../outside.txt"}, role))


# ================================================================================ R3

class ExecutorRule(GuardCase):
    def test_without_a_marker_only_new_task_files_can_be_created(self):
        for tool, args in (
            ("create", {"path": "WORKFLOW_HANDOFFS/t1/report.S1.r1.json", "file_text": "{}"}),
            ("create", {"path": "WORKFLOW_HANDOFFS/t9/evidence/run.txt", "file_text": "x"}),
        ):
            self.assertAllowed(self.pre(tool, args, "executor"))
        result = self.pre("edit", {"path": "src/a.py", "old_str": "1", "new_str": "2"}, "executor")
        self.assertDenied(result, "R3", "no active step marker", "wf step start")
        self.assertDenied(self.pre("create", {"path": "src/new.py", "file_text": "x"}, "executor"), "R3", "wf step start")
        self.assertDenied(self.pre("create", {"path": ".agent-workflow/x.json", "file_text": "x"}, "executor"), "R3")
        self.assertDenied(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json"}, "executor"), "R3", "immutable")

    def test_marker_scope_files_directories_and_union(self):
        self.marker("t1", "S1", ["src/", "tests/test_a.py"])
        for path in ("src/a.py", "src/sub/deep/b.py", "src/new.py", "tests/test_a.py"):
            with self.subTest(path=path):
                self.assertAllowed(self.pre("edit", {"path": path}, "executor"))
        for path in ("srcx/a.py", "tests/other.py", "tests/test_a.pyc", "README.md", "docs/a.md", "../x.py"):
            with self.subTest(path=path):
                result = self.pre("edit", {"path": path}, "executor")
                self.assertDenied(result, "R3")
        self.assertIn("allowed_paths", self.pre("edit", {"path": "README.md"}, "executor")["reason"])
        self.assertIn("step S1 of task t1", self.pre("edit", {"path": "README.md"}, "executor")["reason"])
        # union of two active steps
        self.marker("t2", "S2", ["docs/"])
        self.assertAllowed(self.pre("edit", {"path": "docs/guide.md"}, "executor"))
        self.assertAllowed(self.pre("edit", {"path": "src/a.py"}, "executor"))
        self.assertDenied(self.pre("edit", {"path": "README.md"}, "executor"), "R3")

    def test_scope_entries_are_normalised(self):
        self.marker("t1", "S1", ["./src", "docs\\", str(self.root / "lib"), "", "  ", "../outside", "pkg/sub/../mod.py", 7])
        for path in ("src/a.py", "docs/a.md", "lib/x.py", "pkg/mod.py"):
            with self.subTest(path=path):
                self.assertAllowed(self.pre("edit", {"path": path}, "executor"))
        self.assertDenied(self.pre("edit", {"path": "pkg/sub/x.py"}, "executor"), "R3")
        self.assertDenied(self.pre("edit", {"path": "README.md"}, "executor"), "R3")

    def test_new_files_under_the_task_directory_and_overwrite_exceptions(self):
        self.marker("t1", "S1", ["src/"])
        self.assertAllowed(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t1/report.S1.r1.json", "file_text": "{}"}, "executor"))
        self.assertAllowed(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t1/change/runs/baseline.json", "file_text": "{}"}, "executor"))
        self.assertAllowed(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/.active-step.json"}, "executor"))
        self.assertAllowed(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md"}, "executor"))
        self.assertAllowed(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md", "file_text": "x"}, "executor"))

    def test_existing_artifacts_are_immutable_even_inside_allowed_paths(self):
        self.marker("t1", "S1", ["src/", "WORKFLOW_HANDOFFS/"])
        self.put("WORKFLOW_HANDOFFS/t1/report.S0.r1.json", "{}")
        for tool, args in (
            ("edit", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json"}),
            ("create", {"path": "WORKFLOW_HANDOFFS/t1/report.S0.r1.json", "file_text": "{}"}),
            ("delete_file", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json"}),
            ("delete_file", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md"}),
            ("delete_file", {"path": "WORKFLOW_HANDOFFS/t1/.active-step.json"}),
            ("move_file", {"source": "WORKFLOW_HANDOFFS/t1/plan.r1.json", "destination": "src/p.json"}),
            ("create", {"path": "WORKFLOW_HANDOFFS/loose.json", "file_text": "{}"}),
        ):
            with self.subTest(tool=tool, args=args):
                self.assertDenied(self.pre(tool, args, "executor"), "R3")
        self.assertDenied(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.json"}, "executor"), "R3", "immutable")

    def test_handoff_summary_can_be_overwritten_without_a_marker(self):
        self.assertAllowed(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md"}, "executor"))

    def test_workflow_state_directory_is_never_editable(self):
        self.marker("t1", "S1", [".agent-workflow/", "src/"])
        for path in (".agent-workflow/install.json", ".agent-workflow/hook-state.json", ".agent-workflow/new.json"):
            self.assertDenied(self.pre("edit", {"path": path}, "executor"), "R3", ".agent-workflow")

    def test_apply_patch_is_checked_per_file(self):
        self.marker("t1", "S1", ["src/"])
        ok = patch_text(UPDATE.format("src/a.py"), ADD_SRC.format("src/new.py"), ADD_SRC.format("WORKFLOW_HANDOFFS/t1/report.S1.r1.json"))
        self.assertAllowed(self.pre("apply_patch", {"input": ok}, "executor"))
        self.assertAllowed(self.pre("apply_patch", ok, "executor"))
        for bad in (
            patch_text(UPDATE.format("src/a.py"), UPDATE.format("README.md")),
            patch_text(DELETE.format("README.md")),
            patch_text("*** Update File: src/a.py\n*** Move to: docs/a.py\n@@\n-a\n+b"),
            patch_text(UPDATE.format("WORKFLOW_HANDOFFS/t1/plan.r1.json")),
        ):
            with self.subTest(patch=bad):
                self.assertDenied(self.pre("apply_patch", {"input": bad}, "executor"), "R3")
        self.assertAllowed(self.pre("apply_patch", {"input": patch_text("*** Update File: src/a.py\n*** Move to: src/b.py\n@@\n-a\n+b")}, "executor"))
        diff = "--- a/src/a.py\n+++ b/src/a.py\n@@ -1 +1 @@\n-a\n+b\n"
        self.assertAllowed(self.pre("apply_diff", {"diff": diff}, "executor"))
        self.assertDenied(self.pre("apply_diff", {"diff": diff.replace("src/", "docs/")}, "executor"), "R3")

    def test_shell_tools_are_not_file_mutations(self):
        self.assertAllowed(self.pre("bash", {"command": "echo x > README.md"}, "executor"))
        self.assertAllowed(self.pre("powershell", {"command": "Set-Content README.md x"}, "executor"))

    def test_unreadable_markers_are_ignored_with_a_hint(self):
        self.put("WORKFLOW_HANDOFFS/t1/.active-step.json", "{not json")
        result = self.pre("edit", {"path": "src/a.py"}, "executor")
        self.assertDenied(result, "R3", "no active step marker", "ignored unreadable marker")
        self.put("WORKFLOW_HANDOFFS/t1/.active-step.json", "[1, 2]")
        self.assertDenied(self.pre("edit", {"path": "src/a.py"}, "executor"), "R3")

    def test_marker_without_allowed_paths_grants_nothing_but_counts_as_active(self):
        self.put("WORKFLOW_HANDOFFS/t1/.active-step.json", json.dumps({"schema": 1, "step_id": "S1"}))
        result = self.pre("edit", {"path": "src/a.py"}, "executor")
        self.assertDenied(result, "R3", "none declared")
        self.assertAllowed(self.pre("edit", {"path": "WORKFLOW_HANDOFFS/t1/HANDOFF.md"}, "executor"))

    def test_marker_file_with_utf8_bom_is_read(self):
        path = self.root / "WORKFLOW_HANDOFFS" / "t1" / ".active-step.json"
        path.write_bytes(b"\xef\xbb\xbf" + json.dumps({"step_id": "S1", "allowed_paths": ["src/"]}).encode("utf-8"))
        self.assertAllowed(self.pre("edit", {"path": "src/a.py"}, "executor"))

    def test_other_roles_ignore_markers(self):
        self.marker("t1", "S1", ["src/"])
        self.assertAllowed(self.pre("edit", {"path": "README.md"}, "any"))
        self.assertDenied(self.pre("edit", {"path": "src/a.py"}, "authoring"), "R2")


# ================================================================================ R4

class StopRule(GuardCase):
    def test_active_step_without_report_blocks_at_most_twice(self):
        self.marker("t1", "S1", ["src/"])
        for count in (1, 2):
            result = self.stop()
            self.assertEqual((result["decision"], result["rule"]), ("block", "R4"), result)
            self.assertTrue(result["reason"].startswith("step S1 is still active: produce its report and run `wf step finish`"), result)
            self.assertEqual(self.state()["stop_blocks"], {"t1/S1@2026-01-01T00:00:00Z": count})
        for _ in range(3):
            self.assertAllowed(self.stop())
        self.assertEqual(self.state()["stop_blocks"], {"t1/S1@2026-01-01T00:00:00Z": 2})

    def test_only_the_executor_role_is_blocked(self):
        self.marker("t1", "S1")
        for role in ("authoring", "any", None):
            self.assertAllowed(self.stop(role))
        self.assertIsNone(self.state())

    def test_no_marker_means_no_opinion(self):
        self.assertAllowed(self.stop())
        self.assertIsNone(self.state())

    def test_a_report_for_the_step_ends_the_guard(self):
        self.marker("t1", "S1")
        self.put("WORKFLOW_HANDOFFS/t1/report.S2.r1.json", "{}")  # another step does not count
        self.assertEqual(self.stop()["decision"], "block")
        self.put("WORKFLOW_HANDOFFS/t1/report.S1.r2.json", "{}")
        self.assertAllowed(self.stop())
        self.assertAllowed(self.stop())

    def test_step_ids_are_matched_literally(self):
        self.marker("t1", "S[1]")
        self.put("WORKFLOW_HANDOFFS/t1/report.S1.r1.json", "{}")  # would match as a glob character class
        self.assertEqual(self.stop()["decision"], "block")
        self.put("WORKFLOW_HANDOFFS/t1/report.S[1].r1.json", "{}")
        self.assertAllowed(self.stop())

    def test_a_new_marker_instance_gets_a_fresh_counter(self):
        self.marker("t1", "S1", started="2026-01-01T00:00:00Z")
        self.assertEqual(self.stop()["decision"], "block")
        self.assertEqual(self.stop()["decision"], "block")
        self.assertAllowed(self.stop())
        self.marker("t1", "S1", started="2026-01-02T00:00:00Z")
        self.assertEqual(self.stop()["decision"], "block")
        self.assertEqual(self.state()["stop_blocks"], {"t1/S1@2026-01-02T00:00:00Z": 1})  # stale counters are pruned

    def test_several_pending_steps_are_reported_together(self):
        self.marker("t1", "S1")
        self.marker("t2", "S2")
        result = self.stop()
        self.assertEqual(result["decision"], "block")
        self.assertIn("step S1 is still active", result["reason"])
        self.assertIn("step S2 (task t2)", result["reason"])
        self.assertEqual(sorted(self.state()["stop_blocks"].values()), [1, 1])

    def test_unreadable_state_counts_as_empty_and_unreadable_marker_as_no_marker(self):
        self.marker("t1", "S1")
        (self.root / ".agent-workflow").mkdir()
        (self.root / ".agent-workflow" / "hook-state.json").write_text("garbage{", encoding="utf-8")
        self.assertEqual(self.stop()["decision"], "block")
        self.assertEqual(self.state()["stop_blocks"], {"t1/S1@2026-01-01T00:00:00Z": 1})
        self.put("WORKFLOW_HANDOFFS/t1/.active-step.json", "garbage")
        self.assertAllowed(self.stop())

    def test_marker_without_a_step_id_is_ignored(self):
        self.put("WORKFLOW_HANDOFFS/t1/.active-step.json", json.dumps({"allowed_paths": ["src/"]}))
        self.assertAllowed(self.stop())

    def test_an_unwritable_counter_never_blocks(self):
        self.marker("t1", "S1")
        (self.root / ".agent-workflow").write_text("a file where the directory should be", encoding="utf-8")
        result = self.stop()
        self.assertEqual((result["decision"], result["rule"]), ("allow", "R4"), result)
        self.assertIn("not blocking", result["reason"])

    def test_event_aliases_and_output_shapes(self):
        self.marker("t1", "S1")
        verdict = self.stop(event="Stop")
        self.assertEqual(verdict["decision"], "block")
        self.assertEqual(wg.render_output(verdict, "Stop", {"hook_event_name": "Stop"})["hookSpecificOutput"]["decision"], "block")
        self.assertEqual(self.stop(event="subagentStop")["decision"], "block")

    def test_counters_live_per_process_run(self):
        self.marker("t1", "S1")
        outputs = [self.guard_json(self.run_guard({"cwd": str(self.root)}, event="agentStop", role="executor")) for _ in range(4)]
        self.assertEqual([("decision" in item) for item in outputs], [True, True, False, False])
        self.assertEqual(outputs[0]["decision"], "block")
        self.assertEqual(outputs[0]["reason"].split(":")[0], "step S1 is still active")
        self.assertEqual(outputs[2], {})
        self.assertEqual(self.state()["stop_blocks"], {"t1/S1@2026-01-01T00:00:00Z": 2})


# ================================================================================ modes

class Modes(GuardCase):
    def test_off_allows_everything(self):
        self.assertAllowed(self.pre("bash", {"command": "python wf.py approve x"}, "executor", mode="off"))
        self.assertAllowed(self.pre("edit", {"path": "src/a.py"}, "authoring", mode="off"))
        self.assertAllowed(self.stop(mode="off"))

    def test_warn_keeps_the_rule_but_allows(self):
        result = self.pre("bash", {"command": "python wf.py approve x"}, "any", mode="warn")
        self.assertEqual((result["decision"], result["rule"]), ("allow", "R1"))
        self.assertTrue(result["reason"].startswith("WARN"), result)
        result = self.pre("edit", {"path": "src/a.py"}, "authoring", mode="warn")
        self.assertEqual((result["decision"], result["rule"]), ("allow", "R2"))

    def test_warn_does_not_touch_the_stop_counter(self):
        self.marker("t1", "S1")
        result = self.stop(mode="warn")
        self.assertEqual((result["decision"], result["rule"]), ("allow", "R4"))
        self.assertIsNone(self.state())

    def test_unknown_mode_falls_back_to_enforce(self):
        self.assertDenied(self.pre("bash", {"command": "python wf.py approve x"}, "any", mode="loud"), "R1")
        self.assertDenied(self.pre("bash", {"command": "python wf.py approve x"}, "any", mode=None), "R1")
        self.assertDenied(self.pre("bash", {"command": "python wf.py approve x"}, "any", mode="ENFORCE"), "R1")

    def test_mode_through_the_environment(self):
        payload = {"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}}
        self.assertEqual(self.guard_json(self.run_guard(payload, role="any"))["permissionDecision"], "deny")
        self.assertEqual(self.guard_json(self.run_guard(payload, role="any", env={"WF_GUARD_MODE": "enforce"}))["permissionDecision"], "deny")
        self.assertEqual(self.guard_json(self.run_guard(payload, role="any", env={"WF_GUARD_MODE": "warn"})), {})
        self.assertEqual(self.guard_json(self.run_guard(payload, role="any", env={"WF_GUARD_MODE": "off"})), {})
        log = (self.root / ".agent-workflow" / "hook.log").read_text(encoding="utf-8")
        self.assertIn("mode=warn rule=R1 decision=allow", log)
        self.assertIn("mode=enforce rule=R1 decision=deny", log)
        self.assertNotIn("mode=off", log)


# ================================================================================ command line

class CommandLine(GuardCase):
    def test_deny_through_the_command_line_in_both_styles(self):
        payload = {"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "python skills/agent-workflow/wf.py approve p.json"}}
        out = self.guard_json(self.run_guard(payload, event="preToolUse", role="any"))
        self.assertEqual(sorted(out), ["permissionDecision", "permissionDecisionReason"])
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertIn("human-only", out["permissionDecisionReason"])
        payload = {"hook_event_name": "PreToolUse", "session_id": "s", "cwd": str(self.root), "tool_name": "Bash",
                   "tool_input": {"command": "python skills/agent-workflow/wf.py approve p.json"}}
        out = self.guard_json(self.run_guard(payload, event="PreToolUse", role="any"))
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertEqual(out["hookSpecificOutput"]["hookEventName"], "PreToolUse")

    def test_allow_is_an_empty_object(self):
        payload = {"cwd": str(self.root), "toolName": "view", "toolArgs": {"path": "README.md"}}
        for role in ("any", "authoring", "executor", None):
            self.assertEqual(self.guard_json(self.run_guard(payload, role=role)), {})

    def test_each_rule_through_the_command_line(self):
        create = {"cwd": str(self.root), "toolName": "create", "toolArgs": {"path": "src/new.py", "file_text": "x"}}
        out = self.guard_json(self.run_guard(create, role="authoring"))
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertTrue(out["permissionDecisionReason"].startswith("R2:"))
        out = self.guard_json(self.run_guard(create, role="executor"))
        self.assertTrue(out["permissionDecisionReason"].startswith("R3:"))
        self.marker("t1", "S1", ["src/"])
        self.assertEqual(self.guard_json(self.run_guard(create, role="executor")), {})
        out = self.guard_json(self.run_guard({"cwd": str(self.root)}, event="Stop", role="executor"))
        self.assertEqual(out["decision"], "block")
        self.assertEqual(out["hookSpecificOutput"]["hookEventName"], "Stop")

    def test_inert_without_role_flags_and_markers(self):
        for tool, args in (("create", {"path": "src/new.py", "file_text": "x"}), ("edit", {"path": "../outside.txt"})):
            payload = {"cwd": str(self.root), "toolName": tool, "toolArgs": args}
            self.assertEqual(self.guard_json(self.run_guard(payload, role=None)), {})
            self.assertEqual(self.guard_json(self.run_guard(payload, role="any")), {})
        self.assertEqual(self.guard_json(self.run_guard({"cwd": str(self.root)}, event="agentStop", role=None)), {})
        self.marker("t1", "S1")
        self.assertEqual(self.guard_json(self.run_guard({"cwd": str(self.root)}, event="agentStop", role=None)), {})
        self.assertEqual(self.guard_json(self.run_guard({"cwd": str(self.root)}, event="agentStop", role="authoring")), {})

    def test_root_comes_from_the_flag_then_from_the_payload_cwd(self):
        self.marker("t1", "S1", ["src/"])
        sub = self.root / "src" / "deep"
        sub.mkdir(parents=True)
        payload = {"cwd": str(sub), "toolName": "edit", "toolArgs": {"path": "src/a.py"}}
        self.assertEqual(self.guard_json(self.run_guard(payload, role="executor", root=None)), {})  # root found by walking up from cwd
        payload["toolArgs"] = {"path": "README.md"}
        self.assertEqual(self.guard_json(self.run_guard(payload, role="executor", root=None))["permissionDecision"], "deny")
        payload["workingDirectory"] = payload.pop("cwd")
        self.assertEqual(self.guard_json(self.run_guard(payload, role="executor", root=None))["permissionDecision"], "deny")
        other = self.base / "other"
        (other / ".git").mkdir(parents=True)
        payload = {"cwd": str(sub), "toolName": "edit", "toolArgs": {"path": "src/a.py"}}
        out = self.guard_json(self.run_guard(payload, role="executor", root=other))  # --root wins: no marker there
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertIn("no active step marker", out["permissionDecisionReason"])

    def test_option_syntax_variants(self):
        payload = {"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}}
        proc = self.run_guard(payload, event=None, root=None, extra=["--event=preToolUse", "--role=any", "--root=%s" % self.root, "--unknown", "x"])
        self.assertEqual(self.guard_json(proc)["permissionDecision"], "deny")

    def test_help_prints_usage(self):
        proc = self.run_guard(event=None, root=None, extra=["--help"], raw=b"")
        self.assertEqual(proc.returncode, 0)
        self.assertIn("usage: workflow_guard.py", proc.stdout.decode("utf-8"))

    def test_garbage_input_fails_open(self):
        for event in ("preToolUse", "Stop"):
            for raw in GARBAGE[:6]:
                with self.subTest(event=event, raw=raw[:30]):
                    proc = self.run_guard(event=event, role="executor", raw=raw)
                    self.assertEqual(proc.returncode, 0, proc.stderr)
                    self.assertEqual(proc.stdout.decode("utf-8").strip(), "{}")
                    self.assertEqual(proc.stderr, b"")

    def test_bad_command_lines_fail_open(self):
        payload = {"cwd": str(self.root), "toolName": "create", "toolArgs": {"path": "src/x.py"}}
        for kwargs in (
            {"event": None},
            {"event": "bogus"},
            {"event": "postToolUse"},
            {"event": "preToolUse", "role": "nonsense"},
            {"event": "preToolUse", "root": self.base / "does" / "not" / "exist"},
            {"event": "preToolUse", "extra": ["--event"]},
        ):
            with self.subTest(**{key: str(value) for key, value in kwargs.items()}):
                proc = self.run_guard(payload, **kwargs)
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertEqual(proc.stdout.decode("utf-8").strip(), "{}")

    def test_utf16_and_bom_payloads_are_accepted(self):
        payload = json.dumps({"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}})
        for raw in (payload.encode("utf-8-sig"), payload.encode("utf-16")):
            self.assertEqual(self.guard_json(self.run_guard(event="preToolUse", role="any", raw=raw))["permissionDecision"], "deny")

    def test_non_ascii_text_is_escaped_in_the_output(self):
        payload = {"cwd": str(self.root), "toolName": "create", "toolArgs": {"path": "src/\u00e8\u4e2d.py", "file_text": "x"}}
        proc = self.run_guard(payload, role="authoring")
        raw = proc.stdout.decode("ascii")  # pure ASCII even on legacy consoles
        self.assertIn("\\u00e8", raw)
        self.assertEqual(json.loads(raw)["permissionDecision"], "deny")


GARBAGE = (
    b"", b"not json", b"{", b"[1, 2, 3]", b"\xff\xfe\x00\x01garbage", b"[" * 100000 + b"]" * 100000,
    b"   ", b'"text"', b"null", b"123", b"\x00" * 100, b'{"toolName": "bash", "toolArgs": {"command": ',
)
WEIRD = (  # valid JSON objects with unexpected value types
    b'{"toolName": ["bash"], "toolArgs": 5}', b'{"toolName": "bash", "toolArgs": [[[[[[[[[[1]]]]]]]]]]}',
    b'{"toolName": "edit", "toolArgs": {"path": 5, "files": [1, null, {"path": 7}]}, "cwd": 3}',
    b'{"toolName": "create", "toolArgs": {"path": [1, [2]]}, "cwd": ["x"]}',
)


class FailOpenInProcess(GuardCase):
    def call_main(self, argv, stdin=b""):
        class FakeStdin(object):
            def __init__(self, data):
                self.buffer = io.BytesIO(data)

            def isatty(self):
                return False

        out = io.StringIO()
        with mock.patch.object(sys, "stdin", FakeStdin(stdin)), mock.patch.object(sys, "stdout", out):
            code = wg.main(argv)
        return code, out.getvalue()

    def test_garbage_payloads_give_an_empty_object_for_every_event(self):
        for raw in GARBAGE:
            self.assertEqual(wg.parse_payload(raw), {}, raw[:30])
        for raw in GARBAGE + WEIRD:
            for event in ("preToolUse", "PreToolUse", "agentStop", "Stop", "subagentStop"):
                with self.subTest(event=event, raw=raw[:30]):
                    code, out = self.call_main(["--event", event, "--role", "executor", "--root", str(self.root)], raw)
                    self.assertEqual((code, out), (0, "{}\n"))
        self.assertFalse((self.root / ".agent-workflow").exists())

    def test_oversized_input_is_ignored(self):
        with mock.patch.object(wg, "MAX_STDIN_BYTES", 64):
            self.assertEqual(wg.parse_payload(b'{"toolName": "bash", "pad": "' + b"x" * 100 + b'"}'), {})
            self.assertEqual(wg.parse_payload(b'{"a": 1}'), {"a": 1})
    def test_an_internal_error_prints_an_empty_object_and_is_logged(self):
        payload = json.dumps({"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "x"}}).encode("utf-8")
        with mock.patch.object(wg, "evaluate", side_effect=RuntimeError("boom")):
            code, out = self.call_main(["--event", "preToolUse", "--role", "any", "--root", str(self.root)], payload)
        self.assertEqual((code, out), (0, "{}\n"))
        self.assertIn("internal error (allowed): RuntimeError: boom", (self.root / ".agent-workflow" / "hook.log").read_text(encoding="utf-8"))

    def test_even_a_broken_logger_cannot_break_the_hook(self):
        with mock.patch.object(wg, "evaluate", side_effect=KeyboardInterrupt()), mock.patch.object(wg, "_log", side_effect=OSError("disk")):
            code, out = self.call_main(["--event", "preToolUse", "--root", str(self.root)], b"{}")
        self.assertEqual((code, out), (0, "{}\n"))

    def test_main_prints_the_decision(self):
        payload = json.dumps({"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}}).encode("utf-8")
        code, out = self.call_main(["--event", "preToolUse", "--role", "any", "--root", str(self.root)], payload)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["permissionDecision"], "deny")

    def test_interactive_terminal_input_is_not_read(self):
        class Tty(object):
            buffer = None

            def isatty(self):
                return True

        out = io.StringIO()
        with mock.patch.object(sys, "stdin", Tty()), mock.patch.object(sys, "stdout", out):
            code = wg.main(["--event", "preToolUse", "--root", str(self.root)])
        self.assertEqual((code, out.getvalue()), (0, "{}\n"))


# ================================================================================ root detection

class RootDetection(GuardCase):
    def test_explicit_root_is_taken_as_is(self):
        self.assertEqual(wg.resolve_root(str(self.root), {"cwd": str(self.base)}), str(self.root))

    def test_walks_up_to_the_nearest_marker(self):
        deep = self.root / "a" / "b"
        deep.mkdir(parents=True)
        self.assertEqual(wg.resolve_root(None, {"cwd": str(deep)}), str(self.root))
        self.assertEqual(wg.resolve_root(None, {"workingDirectory": str(deep)}), str(self.root))

    def test_a_git_directory_alone_marks_the_root(self):
        project = self.base / "gitonly"
        (project / ".git").mkdir(parents=True)
        (project / "pkg" / "sub").mkdir(parents=True)
        self.assertEqual(wg.resolve_root(None, {"cwd": str(project / "pkg" / "sub")}), str(project))

    def test_workflow_markers_win_over_a_nested_git_directory(self):
        nested = self.root / "tools" / "sub"
        (nested / ".git").mkdir(parents=True)
        self.assertEqual(wg.resolve_root(None, {"cwd": str(nested)}), str(self.root))  # WORKFLOW_HANDOFFS from setUp
        project = self.base / "state-only"
        (project / ".agent-workflow").mkdir(parents=True)
        (project / "vendor" / "lib" / ".git").mkdir(parents=True)
        self.assertEqual(wg.resolve_root(None, {"cwd": str(project / "vendor" / "lib")}), str(project))

    def test_missing_payload_directory_falls_back_to_the_process_directory(self):
        with mock.patch.object(os, "getcwd", return_value=str(self.root)):
            self.assertEqual(wg.resolve_root(None, {"cwd": str(self.base / "missing")}), str(self.root))
            self.assertEqual(wg.resolve_root(None, {}), str(self.root))
            self.assertEqual(wg.resolve_root(None, None), str(self.root))


# ================================================================================ isolation, log

class Isolation(GuardCase):
    def test_nothing_outside_the_state_directory_is_ever_written(self):
        self.marker("t1", "S1", ["src/"])
        before = self.snapshot()
        scenarios = (
            ({"toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}}, "preToolUse", "any"),
            ({"toolName": "create", "toolArgs": {"path": "src/n.py"}}, "preToolUse", "authoring"),
            ({"toolName": "create", "toolArgs": {"path": "README.md"}}, "preToolUse", "executor"),
            ({"toolName": "create", "toolArgs": {"path": "src/ok.py"}}, "preToolUse", "executor"),
            ({}, "agentStop", "executor"),
            ({}, "Stop", "executor"),
            ({"toolName": "bash", "toolArgs": {"command": "python wf.py upgrade --apply"}}, "PreToolUse", "executor"),
        )
        for payload, event, role in scenarios:
            payload = dict(payload, cwd=str(self.root))
            for mode in ("enforce", "warn", "off"):
                wg.evaluate(payload, event, role, self.root, mode)
            for mode in ("enforce", "warn"):
                self.guard_json(self.run_guard(payload, event=event, role=role, env={"WF_GUARD_MODE": mode}))
        self.guard_json(self.run_guard(event="preToolUse", raw=b"garbage"))
        self.assertEqual(self.snapshot(), before)
        names = sorted(path.name for path in (self.root / ".agent-workflow").iterdir())
        self.assertEqual(names, ["hook-state.json", "hook.log"])

    def test_nothing_is_created_when_there_is_nothing_to_report(self):
        for payload, event, role in (
            ({"toolName": "view", "toolArgs": {"path": "README.md"}}, "preToolUse", "authoring"),
            ({"toolName": "bash", "toolArgs": {"command": "ls"}}, "preToolUse", "any"),
            ({}, "agentStop", "executor"),
        ):
            self.guard_json(self.run_guard(dict(payload, cwd=str(self.root)), event=event, role=role))
        self.assertFalse((self.root / ".agent-workflow").exists())

    def test_the_log_stays_small_and_rotates_by_truncation(self):
        log_dir = self.root / ".agent-workflow"
        log_dir.mkdir()
        log = log_dir / "hook.log"
        log.write_bytes(b"".join(b"2026-01-01T00:00:00Z old entry number %06d\n" % index for index in range(4000)))
        self.assertGreater(log.stat().st_size, 100 * 1024)
        payload = {"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}}
        self.guard_json(self.run_guard(payload, role="any"))
        data = log.read_bytes()
        self.assertLessEqual(len(data), 100 * 1024)
        lines = data.decode("utf-8").splitlines()
        self.assertTrue(all(re.match(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ ", line) for line in lines), lines[:2])
        self.assertIn("rule=R1 decision=deny", lines[-1])
        self.assertIn("old entry number 003999", lines[-2])
        for _ in range(3):
            self.guard_json(self.run_guard(payload, role="any"))
        self.assertLessEqual(log.stat().st_size, 100 * 1024)

    def test_log_lines_do_not_carry_the_command_text(self):
        secret = "python wf.py approve x --token SECRET-123"
        self.guard_json(self.run_guard({"cwd": str(self.root), "toolName": "bash", "toolArgs": {"command": secret}}, role="any"))
        log = (self.root / ".agent-workflow" / "hook.log").read_text(encoding="utf-8")
        self.assertNotIn("SECRET-123", log)
        self.assertIn("tool=bash", log)
        self.assertEqual(len(log.splitlines()), 1)


# ================================================================================ platform specifics

@unittest.skipUnless(os.name == "nt", "Windows path semantics")
class WindowsPaths(GuardCase):
    def test_drive_letter_unc_uri_and_msys_forms(self):
        target = self.root / "WORKFLOW_HANDOFFS" / "t2" / "brief.json"
        backslashes = str(target)
        forwards = backslashes.replace("\\", "/")
        forms = (
            backslashes,
            forwards,
            backslashes[0].lower() + backslashes[1:],
            backslashes[0].upper() + backslashes[1:],
            backslashes.upper(),
            "\\\\?\\" + backslashes,
            "file:///" + urllib.parse.quote(forwards[0].lower() + forwards[1:]),
            "/" + forwards[0].lower() + forwards[2:],  # Git Bash style /c/Users/...
        )
        for form in forms:
            with self.subTest(form=form):
                self.assertAllowed(self.pre("create", {"path": form, "file_text": "x"}, "authoring"))
        outside = str(self.base / "elsewhere" / "brief.json")
        self.assertDenied(self.pre("create", {"path": outside, "file_text": "x"}, "authoring"), "R2")
        other_drive = "Z:\\nowhere\\x.json" if self.root.drive.upper() != "Z:" else "Y:\\nowhere\\x.json"
        self.assertDenied(self.pre("create", {"path": other_drive, "file_text": "x"}, "authoring"), "R2")
        self.assertDenied(self.pre("create", {"path": "\\\\server\\share\\x.json", "file_text": "x"}, "authoring"), "R2")

    def test_paths_are_case_insensitive(self):
        self.assertAllowed(self.pre("create", {"path": "workflow_handoffs/T2/brief.json", "file_text": "x"}, "authoring"))
        self.assertDenied(self.pre("create", {"path": "workflow_handoffs/t1/PLAN.R1.JSON", "file_text": "x"}, "authoring"), "R2", "already exists")
        self.assertAllowed(self.pre("edit", {"path": "workflow_handoffs/t1/handoff.md"}, "authoring"))
        self.marker("t1", "S1", ["Src/"])
        self.assertAllowed(self.pre("edit", {"path": "SRC/a.py"}, "executor"))
        self.assertDenied(self.pre("edit", {"path": "workflow_handoffs/t1/Plan.r1.json"}, "executor"), "R3", "immutable")
        self.assertDenied(self.pre("edit", {"path": ".AGENT-WORKFLOW/x.json"}, "executor"), "R3")

    def test_reports_and_markers_match_case_insensitively(self):
        self.marker("t1", "S1")
        self.put("WORKFLOW_HANDOFFS/t1/REPORT.s1.R1.JSON", "{}")
        self.assertAllowed(self.stop())


@unittest.skipIf(os.name == "nt", "POSIX path semantics")
class PosixPaths(GuardCase):
    def test_paths_are_case_sensitive(self):
        self.assertDenied(self.pre("create", {"path": "workflow_handoffs/t2/brief.json", "file_text": "x"}, "authoring"), "R2")
        self.assertAllowed(self.pre("create", {"path": "WORKFLOW_HANDOFFS/t2/brief.json", "file_text": "x"}, "authoring"))


if __name__ == "__main__":
    unittest.main()
