"""Tests for wflib.render_agents (agent rendering), harness/profiles.json, hooks/hooks.example.json and wflib.hooks_cmd.

Real agent files are read from ``<root>/agents`` (read-only); everything that is written lives in temporary directories.
"""
from __future__ import annotations

import argparse
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wflib import frontmatter as fm  # noqa: E402
from wflib import hooks_cmd  # noqa: E402
from wflib import render_agents as ra  # noqa: E402
from wflib.common import WfError  # noqa: E402

SKILL = Path(__file__).resolve().parents[1]
ROOT = SKILL.parents[1]
AGENTS = ROOT / "agents"
PROFILES = SKILL / "harness" / "profiles.json"
EXAMPLE = SKILL / "hooks" / "hooks.example.json"
GUARD = SKILL / "hooks" / "workflow_guard.py"
WF = SKILL / "wf.py"

NAMES = ["Promptizer", "Prompter", "Planner", "Executor", "MCP Agent"]
AUTHORING = ["Promptizer", "Prompter", "Planner"]

# Path tokens are assembled at run time on purpose: when the skill is installed in another layout this file is
# rendered like every text file, and a literal category directory followed by a slash and a name would be rewritten.
SK = "skills"
GUARD_REL = "/agent-workflow/hooks/workflow_guard.py"
GUARD_DEFAULT = SK + GUARD_REL


def real_agents():
    files = sorted(AGENTS.glob("*.agent.md")) if AGENTS.is_dir() else []
    return [(path.name, path.read_bytes().decode("utf-8")) for path in files]


def body_raw(text):
    """The text after the closing front matter fence, byte for byte."""
    newline = "\r\n" if "\r\n" in text else "\n"
    marker = newline + "---" + newline
    return text[text.find(marker, 3) + len(marker):]


def to_lf(text):
    return text.replace("\r\n", "\n")


def to_crlf(text):
    return to_lf(text).replace("\n", "\r\n")


SAMPLE_BODY = (
    "\n"
    "# Planner\n"
    "\n"
    "Body with a fence-like line\n"
    "---\n"
    "and more text.\n"
)

SAMPLE = (
    "---\n"
    "description: >-\n"
    "  Short description\n"
    "  continues here.\n"
    "name: Planner\n"
    "argument-hint: Give a task\n"
    "user-invocable: true\n"
    "tools:\n"
    "  - read_file\n"
    "  - create_file\n"
    "handoffs:\n"
    "  - label: Next\n"
    "    agent: Executor\n"
    "    prompt: >-\n"
    "      Do it.\n"
    "    send: true\n"
    "---\n"
) + SAMPLE_BODY


def front_of(text):
    front, _ = fm.split(text)
    assert front is not None, text
    return front


def keys_of(text):
    return [key for key, _ in fm.blocks(front_of(text))]


def block_lines(text, key):
    return fm.get_block(front_of(text), key)


def load_guard():
    spec = importlib.util.spec_from_file_location("workflow_guard_for_render_tests", str(GUARD))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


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


def run_cli(*argv, cwd=None):
    """Run ``wf``-style arguments through hooks_cmd.register(): returns (exit code, stdout, error message)."""
    parser = argparse.ArgumentParser(prog="wf")
    subparsers = parser.add_subparsers(dest="command")
    hooks_cmd.register(subparsers)
    args = parser.parse_args(list(argv))
    out = io.StringIO()
    previous = os.getcwd()
    try:
        if cwd is not None:
            os.chdir(str(cwd))
        with contextlib.redirect_stdout(out):
            try:
                code = args.func(args)
            except WfError as error:
                return 2, out.getvalue(), str(error)
    finally:
        os.chdir(previous)
    return code, out.getvalue(), ""


class TempCase(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(os.path.realpath(tmp.name))


# ================================================================================ profiles.json

class ProfilesShape(unittest.TestCase):
    def setUp(self):
        self.text = PROFILES.read_text(encoding="utf-8")
        self.data = json.loads(self.text)

    def test_file_is_valid_json_without_bom_and_documented(self):
        self.assertFalse(self.text.startswith("\ufeff"))
        self.assertEqual(self.data["profiles_version"], 1)
        self.assertIsInstance(self.data["about"], str)
        self.assertGreater(len(self.data["about"]), 40)
        for key in ("requires_agent_profile", "hooks_supported", "tool_aliases", "agents.<name>.tools", "agents.<name>.drop",
                    "agents.<name>.guard_role", "agents.<name>.hooks"):
            self.assertIn(key, self.data["fields"], key)
        self.assertTrue(all(url.startswith("https://") for url in self.data["sources"]))
        self.assertEqual(self.data["hook_events"], ["PreToolUse", "Stop"])

    def test_harnesses_and_agents(self):
        self.assertEqual(sorted(self.data["harnesses"]), ["copilot", "local"])
        for harness, profile in self.data["harnesses"].items():
            self.assertIsInstance(profile["description"], str, harness)
            self.assertIsInstance(profile["requires_agent_profile"], bool)
            self.assertIsInstance(profile["hooks_supported"], bool)
            self.assertEqual(list(profile["agents"]), NAMES, harness)
            for name, agent in profile["agents"].items():
                self.assertEqual(sorted(agent), ["drop", "guard_role", "hooks", "tools"], (harness, name))
                self.assertTrue(agent["tools"] is None or (isinstance(agent["tools"], list) and all(isinstance(t, str) for t in agent["tools"])))
                self.assertIsInstance(agent["drop"], list)
                self.assertIn(agent["guard_role"], ("authoring", "executor", "none"))
                self.assertTrue(set(agent["hooks"]) <= set(self.data["hook_events"]))

    def test_copilot_profile_matches_the_design(self):
        copilot = self.data["harnesses"]["copilot"]
        self.assertTrue(copilot["requires_agent_profile"])
        self.assertTrue(copilot["hooks_supported"])
        self.assertEqual(copilot["tool_aliases"], ["read", "search", "edit", "execute", "agent", "web", "todo", "*"])
        agents = copilot["agents"]
        for name in AUTHORING:
            self.assertEqual(agents[name]["tools"], ["read", "search", "edit"], name)
            self.assertEqual((agents[name]["guard_role"], agents[name]["hooks"]), ("authoring", ["PreToolUse"]), name)
        self.assertEqual(agents["Executor"]["tools"], ["read", "search", "edit", "execute"])
        self.assertEqual((agents["Executor"]["guard_role"], agents["Executor"]["hooks"]), ("executor", ["PreToolUse", "Stop"]))
        self.assertIsNone(agents["MCP Agent"]["tools"])
        self.assertEqual((agents["MCP Agent"]["guard_role"], agents["MCP Agent"]["hooks"]), ("none", []))
        for name, agent in agents.items():
            self.assertEqual(agent["drop"], ["handoffs", "argument-hint"], name)
            if agent["tools"] is not None:
                self.assertTrue(set(agent["tools"]) <= set(copilot["tool_aliases"]), name)

    def test_local_profile_is_the_identity(self):
        local = self.data["harnesses"]["local"]
        self.assertFalse(local["requires_agent_profile"])
        self.assertFalse(local["hooks_supported"])
        for name, agent in local["agents"].items():
            self.assertEqual((agent["tools"], agent["drop"], agent["hooks"]), (None, [], []), name)

    def test_every_shipped_agent_has_a_profile_and_a_known_name(self):
        agents = real_agents()
        if not agents:
            self.skipTest("no agents directory next to the skills directory")
        for harness in ("local", "copilot"):
            known = {name.casefold() for name in self.data["harnesses"][harness]["agents"]}
            for filename, text in agents:
                self.assertIn((ra.agent_name(text) or "").casefold(), known, (harness, filename))
        self.assertEqual(sorted(ra.agent_name(text) for _, text in agents), sorted(NAMES))

    def test_loader_errors_are_value_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "nope.json"
            with self.assertRaisesRegex(ValueError, "cannot read"):
                ra.load_profiles(missing)
            broken = Path(tmp) / "broken.json"
            broken.write_text("{not json", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "not valid JSON"):
                ra.load_profiles(broken)
            wrong = Path(tmp) / "wrong.json"
            wrong.write_text("[]", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "no 'harnesses'"):
                ra.load_profiles(wrong)
        self.assertEqual(ra.harness_names(), ["copilot", "local"])


# ================================================================================ local = identity

class LocalIdentity(unittest.TestCase):
    def setUp(self):
        self.agents = real_agents()
        if not self.agents:
            self.skipTest("no agents directory next to the skills directory")

    def test_the_five_real_files_are_byte_identical(self):
        self.assertEqual(len(self.agents), 5)
        for filename, text in self.agents:
            for options in (None, {}, {"skills_dir": ".github/skills"}, {"models": {}}, {"model_policy": None}, {"unknown": 1}):
                with self.subTest(file=filename, options=options):
                    rendered = ra.render_agent(text, "local", options)
                    self.assertEqual(rendered, text)
                    self.assertEqual(rendered.encode("utf-8"), text.encode("utf-8"))

    def test_the_shipped_files_keep_their_newline_style(self):
        for filename, text in self.agents:
            rendered = ra.render_agent(text, "local")
            self.assertEqual(fm.detect_newline(rendered), fm.detect_newline(text), filename)
            if "\r\n" in text:
                self.assertNotIn("\n", rendered.replace("\r\n", ""), filename)

    def test_lf_copies_are_identical_too(self):
        for filename, text in self.agents:
            lf = to_lf(text)
            self.assertEqual(ra.render_agent(lf, "local"), lf, filename)

    def test_identity_does_not_need_a_known_agent_name_or_even_front_matter(self):
        for text in (SAMPLE.replace("name: Planner", "name: Somebody Else"), "no front matter\n", "", "---\nname: x\n"):
            self.assertEqual(ra.render_agent(text, "local"), text)

    def test_hooks_are_ignored_for_local(self):
        # the installer passes with_hooks as an install-wide flag (repo-level file) even for the local harness
        for options in ({"with_hooks": True}, {"with_hooks": True, "skills_dir": ".github/skills"}):
            for filename, text in self.agents:
                self.assertEqual(ra.render_agent(text, "local", options), text, filename)
        rendered = ra.render_agent(SAMPLE, "local", {"with_hooks": True, "models": {"Planner": "m"}})
        self.assertNotIn("workflow_guard", rendered)
        self.assertIn("\nmodel: m\n", rendered)
        self.assertFalse(ra.supports_hooks("local"))
        self.assertTrue(ra.supports_hooks("copilot"))


# ================================================================================ copilot

class CopilotRendering(unittest.TestCase):
    def setUp(self):
        self.agents = real_agents()
        if not self.agents:
            self.skipTest("no agents directory next to the skills directory")
        self.profiles = ra.load_profiles()["harnesses"]["copilot"]["agents"]

    def test_tools_become_aliases_and_unsupported_keys_are_dropped(self):
        for filename, text in self.agents:
            with self.subTest(file=filename):
                rendered = ra.render_agent(text, "copilot")
                name = ra.agent_name(text)
                profile = self.profiles[name]
                front = front_of(rendered)
                if profile["tools"] is None:
                    self.assertEqual(fm.get_list(front, "tools"), fm.get_list(front_of(text), "tools"))
                    self.assertTrue(fm.get_list(front, "tools")[0].startswith("mcp_"))
                else:
                    self.assertEqual(fm.get_list(front, "tools"), profile["tools"])
                for key in ("handoffs", "argument-hint"):
                    self.assertIsNone(fm.get_block(front, key), key)
                self.assertNotIn("hooks", keys_of(rendered))

    def test_everything_else_is_kept(self):
        for filename, text in self.agents:
            with self.subTest(file=filename):
                rendered = ra.render_agent(text, "copilot")
                before = {key: lines for key, lines in fm.blocks(front_of(text))}
                after = {key: lines for key, lines in fm.blocks(front_of(rendered))}
                for key in ("description", "name", "user-invocable"):
                    self.assertEqual(after[key], before[key], key)
                self.assertEqual(set(before) - set(after), {"handoffs", "argument-hint"} & set(before))
                self.assertEqual(set(after) - set(before), set())
                self.assertEqual(list(after), [key for key in before if key in after])  # same order

    def test_the_body_stays_byte_identical_and_newlines_are_kept(self):
        for filename, text in self.agents:
            for variant, newline in ((text, fm.detect_newline(text)), (to_lf(text), "\n"), (to_crlf(text), "\r\n")):
                for options in (None, {"with_hooks": True}, {"models": {"*": ["m"]}, "with_hooks": True}):
                    with self.subTest(file=filename, newline=repr(newline), options=options):
                        rendered = ra.render_agent(variant, "copilot", options)
                        self.assertEqual(body_raw(rendered), body_raw(variant))
                        self.assertTrue(rendered.endswith(body_raw(variant)))
                        self.assertEqual(fm.detect_newline(rendered), newline)
                        if newline == "\r\n":
                            self.assertNotIn("\n", rendered.replace("\r\n", ""))
                        else:
                            self.assertNotIn("\r", rendered)
                        self.assertTrue(rendered.startswith("---" + newline))

    def test_every_rendering_parses_with_the_front_matter_helpers(self):
        option_sets = (None, {"with_hooks": True}, {"with_hooks": True, "skills_dir": ".github/skills", "models": {"*": ["a", "b"]},
                                                    "model_policy": "required", "reasoning_effort": {"*": "high"}})
        for filename, text in self.agents:
            for options in option_sets:
                with self.subTest(file=filename, options=options):
                    rendered = ra.render_agent(text, "copilot", options)
                    front, body = fm.split(rendered)
                    self.assertIsNotNone(front)
                    blocks = fm.blocks(front)
                    keys = [key for key, _ in blocks]
                    self.assertEqual(len(keys), len(set(keys)), keys)
                    for key, lines in blocks:
                        self.assertTrue(lines[0].startswith(key + ":"), lines[0])
                    self.assertEqual(fm.get_value(front, "name"), ra.agent_name(text))
                    self.assertEqual(body, fm.split(text)[1])

    def test_idempotent_and_deterministic(self):
        option_sets = (
            None,
            {"with_hooks": True},
            {"with_hooks": True, "skills_dir": ".github/skills"},
            {"models": {"Planner": ["m1", "m2"], "Executor": "m3"}, "model_policy": "required", "reasoning_effort": {"Planner": "high"}},
            {"with_hooks": True, "models": {"*": ["m1"]}, "model_policy": "preferred", "reasoning_effort": {"*": "low"}},
        )
        for filename, text in self.agents:
            for options in option_sets:
                for harness in ("copilot", "local") if not (options or {}).get("with_hooks") else ("copilot",):
                    with self.subTest(file=filename, harness=harness, options=options):
                        once = ra.render_agent(text, harness, options)
                        self.assertEqual(ra.render_agent(once, harness, options), once)
                        self.assertEqual(ra.render_agent(text, harness, options), once)

    def test_options_are_not_modified(self):
        options = {"with_hooks": True, "models": {"Planner": ["a"]}, "reasoning_effort": {"Planner": "high"}, "skills_dir": "skills"}
        snapshot = copy.deepcopy(options)
        ra.render_agent(SAMPLE, "copilot", options)
        self.assertEqual(options, snapshot)

    def test_synthetic_agent(self):
        rendered = ra.render_agent(SAMPLE, "copilot")
        self.assertEqual(rendered, (
            "---\n"
            "description: >-\n"
            "  Short description\n"
            "  continues here.\n"
            "name: Planner\n"
            "user-invocable: true\n"
            "tools:\n"
            "  - read\n"
            "  - search\n"
            "  - edit\n"
            "---\n" + SAMPLE_BODY
        ))
        self.assertEqual(body_raw(rendered), SAMPLE_BODY)

    def test_agent_names_match_case_insensitively(self):
        rendered = ra.render_agent(SAMPLE.replace("name: Planner", "name: planner"), "copilot")
        self.assertEqual(fm.get_list(front_of(rendered), "tools"), ["read", "search", "edit"])

    def test_a_tools_block_is_added_when_the_agent_has_none(self):
        text = "---\nname: Executor\ndescription: d\n---\nbody\n"
        rendered = ra.render_agent(text, "copilot")
        self.assertEqual(fm.get_list(front_of(rendered), "tools"), ["read", "search", "edit", "execute"])
        self.assertEqual(rendered, "---\nname: Executor\ndescription: d\ntools:\n  - read\n  - search\n  - edit\n  - execute\n---\nbody\n")

    def test_edge_formats_are_preserved(self):
        base = "---\nname: Planner\ntools:\n  - read_file\n---\nbody\n"
        self.assertEqual(ra.render_agent("\ufeff" + base, "copilot")[:1], "\ufeff")
        self.assertTrue(ra.render_agent("\ufeff" + base, "copilot").endswith("---\nbody\n"))
        no_final_newline = "---\nname: Planner\ntools:\n  - read_file\n---"
        self.assertTrue(ra.render_agent(no_final_newline, "copilot").endswith("  - edit\n---"))
        comment = "---\n# yaml-language-server: $schema=x\nname: Planner\ntools:\n  - read_file\n---\nbody\n"
        rendered = ra.render_agent(comment, "copilot", {"models": {"*": ["m"]}})
        self.assertTrue(rendered.startswith("---\n# yaml-language-server: $schema=x\nname: Planner\n"), rendered)
        self.assertIn("model: m", rendered)
        mixed = "---\r\nname: Planner\r\ntools:\r\n  - read_file\r\n---\nbody\nmore\n"
        self.assertNotIn("\n", ra.render_agent(mixed, "copilot").replace("\r\n", ""))  # one style, the dominant one

    def test_errors(self):
        with self.assertRaisesRegex(ValueError, "unknown harness 'vscode'.*copilot, local"):
            ra.render_agent(SAMPLE, "vscode")
        with self.assertRaisesRegex(ValueError, "unknown harness"):
            ra.render_agent(SAMPLE, None)
        with self.assertRaisesRegex(ValueError, "unknown agent 'Somebody Else'.*Promptizer"):
            ra.render_agent(SAMPLE.replace("name: Planner", "name: Somebody Else"), "copilot")
        with self.assertRaisesRegex(ValueError, "no 'name'"):
            ra.render_agent(SAMPLE.replace("name: Planner\n", ""), "copilot")
        with self.assertRaisesRegex(ValueError, "no YAML front matter"):
            ra.render_agent("just text\n", "copilot")
        with self.assertRaisesRegex(ValueError, "duplicate front matter key"):
            ra.render_agent(SAMPLE.replace("user-invocable: true\n", "user-invocable: true\nname: Planner\n"), "copilot")

    def test_custom_profiles_can_be_passed(self):
        profiles = {"harnesses": {"x": {"requires_agent_profile": False, "hooks_supported": False, "agents": {
            "Planner": {"tools": ["read"], "drop": ["handoffs"], "guard_role": "none", "hooks": []}}}}}
        rendered = ra.render_agent(SAMPLE, "x", None, profiles)
        self.assertEqual(fm.get_list(front_of(rendered), "tools"), ["read"])
        self.assertIsNotNone(fm.get_block(front_of(rendered), "argument-hint"))  # not dropped by this profile
        self.assertIsNone(fm.get_block(front_of(rendered), "handoffs"))
        self.assertEqual(ra.render_agent(SAMPLE.replace("Planner", "Other"), "x", None, profiles), SAMPLE.replace("Planner", "Other"))
        bad = copy.deepcopy(profiles)
        bad["harnesses"]["x"]["agents"]["Planner"]["tools"] = ["read", "teleport"]
        bad["harnesses"]["x"]["tool_aliases"] = ["read"]
        with self.assertRaisesRegex(ValueError, "unknown tool alias"):
            ra.render_agent(SAMPLE, "x", None, bad)
        bad["harnesses"]["x"]["agents"]["Planner"]["tools"] = ["read"]
        bad["harnesses"]["x"]["agents"]["Planner"]["guard_role"] = "root"
        with self.assertRaisesRegex(ValueError, "guard_role"):
            ra.render_agent(SAMPLE, "x", None, bad)


# ================================================================================ hooks block

class HooksBlock(unittest.TestCase):
    EXECUTOR = (
        "hooks:\n"
        "  PreToolUse:\n"
        "    - type: command\n"
        "      command: python3 {g} --event PreToolUse --role executor\n"
        "      windows: python {g} --event PreToolUse --role executor\n"
        "  Stop:\n"
        "    - type: command\n"
        "      command: python3 {g} --event Stop --role executor\n"
        "      windows: python {g} --event Stop --role executor"
    ).format(g=GUARD_DEFAULT)
    AUTHORING = (
        "hooks:\n"
        "  PreToolUse:\n"
        "    - type: command\n"
        "      command: python3 {g} --event PreToolUse --role authoring\n"
        "      windows: python {g} --event PreToolUse --role authoring"
    ).format(g=GUARD_DEFAULT)

    def setUp(self):
        self.agents = real_agents()

    def test_exact_block_for_the_executor_and_the_authoring_roles(self):
        executor = ra.render_agent("---\nname: Executor\n---\nbody\n", "copilot", {"with_hooks": True})
        self.assertEqual("\n".join(block_lines(executor, "hooks")), self.EXECUTOR)
        for name in AUTHORING:
            rendered = ra.render_agent("---\nname: %s\n---\nbody\n" % name, "copilot", {"with_hooks": True})
            self.assertEqual("\n".join(block_lines(rendered, "hooks")), self.AUTHORING, name)
            self.assertNotIn("--event Stop", rendered)

    def test_shape_per_real_agent(self):
        if not self.agents:
            self.skipTest("no agents directory next to the skills directory")
        for filename, text in self.agents:
            name = ra.agent_name(text)
            rendered = ra.render_agent(text, "copilot", {"with_hooks": True})
            block = block_lines(rendered, "hooks")
            if name == "MCP Agent":
                self.assertIsNone(block, filename)
                self.assertEqual(rendered, ra.render_agent(text, "copilot"))
                continue
            events = [match.group(1) for match in (re.match(r"^  (\w+):$", line) for line in block) if match]
            self.assertEqual(events, ["PreToolUse", "Stop"] if name == "Executor" else ["PreToolUse"], filename)
            role = "executor" if name == "Executor" else "authoring"
            commands = [line.strip() for line in block if line.strip().startswith(("command:", "windows:"))]
            self.assertEqual(len(commands), 2 * len(events))
            for line in commands:
                self.assertRegex(line, r"^(command: python3|windows: python) %s --event (PreToolUse|Stop) --role %s$" % (re.escape(GUARD_DEFAULT), role))
            self.assertEqual([line.split(":")[0] for line in commands], ["command", "windows"] * len(events))
            self.assertTrue(all(line.startswith("command: python3 ") for line in commands[0::2]))
            self.assertTrue(all(line.startswith("windows: python ") for line in commands[1::2]))
            self.assertEqual(block[0], "hooks:")
            self.assertEqual(sum(1 for line in block if line.strip() == "- type: command"), len(events))

    def test_the_guard_script_named_in_the_commands_exists(self):
        self.assertTrue((ROOT / ra.guard_script_path(SK)).is_file())
        self.assertEqual(ra.guard_script_path(SK), GUARD_DEFAULT)
        self.assertEqual(ra.guard_script_path(".github/" + SK), ".github/" + GUARD_DEFAULT)

    def test_the_events_and_roles_are_understood_by_the_guard(self):
        guard = load_guard()
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(os.path.realpath(tmp))
            (repo / ".git").mkdir()
            for name, role in (("Promptizer", "authoring"), ("Executor", "executor")):
                rendered = ra.render_agent("---\nname: %s\n---\nbody\n" % name, "copilot", {"with_hooks": True})
                found = re.findall(r"--event (\w+) --role (\w+)", "\n".join(block_lines(rendered, "hooks")))
                self.assertTrue(found)
                for event, found_role in found:
                    self.assertEqual(found_role, role)
                    self.assertIsNotNone(guard._event_kind(event), event)
                    self.assertEqual(guard._norm_role(found_role), role)
                payload = {"hook_event_name": "PreToolUse", "cwd": str(repo), "tool_name": "Write", "tool_input": {"file_path": "src/x.py"}}
                verdict = guard.evaluate(payload, "PreToolUse", role, repo)
                self.assertEqual((verdict["decision"], verdict["rule"]), ("deny", "R2" if role == "authoring" else "R3"))

    def test_skills_dir_variants(self):
        cases = {
            ".github/skills": ".github/" + GUARD_DEFAULT,
            "./skills/": GUARD_DEFAULT,
            ".github\\skills\\": ".github/" + GUARD_DEFAULT,
            "": GUARD_DEFAULT,
            None: GUARD_DEFAULT,
            "tools/ai/skills": "tools/ai/" + GUARD_DEFAULT,
        }
        for skills_dir, expected in cases.items():
            with self.subTest(skills_dir=skills_dir):
                rendered = ra.render_agent("---\nname: Executor\n---\nbody\n", "copilot", {"with_hooks": True, "skills_dir": skills_dir})
                text = "\n".join(block_lines(rendered, "hooks"))
                self.assertIn("command: python3 %s --event PreToolUse --role executor" % expected, text)
                self.assertIn("windows: python %s --event Stop --role executor" % expected, text)
        spaced = ra.render_agent("---\nname: Executor\n---\nbody\n", "copilot", {"with_hooks": True, "skills_dir": "my skills"})
        self.assertIn('command: python3 "my ' + GUARD_DEFAULT + '" --event PreToolUse --role executor', spaced)
        with self.assertRaisesRegex(ValueError, "control characters"):
            ra.render_agent("---\nname: Executor\n---\n", "copilot", {"with_hooks": True, "skills_dir": "a\nb"})
        with self.assertRaisesRegex(ValueError, "not '.'"):
            ra.render_agent("---\nname: Executor\n---\n", "copilot", {"with_hooks": True, "skills_dir": "./"})

    def test_re_rendering_replaces_our_block_and_refuses_a_foreign_one(self):
        text = "---\nname: Executor\n---\nbody\n"
        first = ra.render_agent(text, "copilot", {"with_hooks": True, "skills_dir": "skills"})
        second = ra.render_agent(first, "copilot", {"with_hooks": True, "skills_dir": ".github/skills"})
        self.assertEqual(second, ra.render_agent(text, "copilot", {"with_hooks": True, "skills_dir": ".github/skills"}))
        self.assertEqual(keys_of(second).count("hooks"), 1)
        # without with_hooks an existing block is left alone
        self.assertEqual(ra.render_agent(second, "copilot"), second)
        foreign = "---\nname: Executor\nhooks:\n  PostToolUse:\n    - type: command\n      command: ./format.sh\n---\nbody\n"
        rendered = ra.render_agent(foreign, "copilot")
        self.assertEqual(block_lines(rendered, "hooks"), block_lines(foreign, "hooks"))
        self.assertEqual(fm.get_list(front_of(rendered), "tools"), ["read", "search", "edit", "execute"])
        with self.assertRaisesRegex(ValueError, "already defines its own `hooks:` block"):
            ra.render_agent(foreign, "copilot", {"with_hooks": True})

    def test_hooks_for_unknown_event_in_a_profile_are_rejected(self):
        profiles = {"harnesses": {"c": {"hooks_supported": True, "requires_agent_profile": True, "agents": {
            "Executor": {"tools": None, "drop": [], "guard_role": "executor", "hooks": ["PostToolUse"]}}}}, "hook_events": ["PreToolUse", "Stop"]}
        with self.assertRaisesRegex(ValueError, "unknown hook event"):
            ra.render_agent("---\nname: Executor\n---\n", "c", {"with_hooks": True}, profiles)


# ================================================================================ model options

class ModelOptions(unittest.TestCase):
    def setUp(self):
        self.agents = real_agents()

    def test_local_only_touches_the_model_blocks_of_the_named_agent(self):
        if not self.agents:
            self.skipTest("no agents directory next to the skills directory")
        options = {"models": {"Planner": ["gpt-x", "claude-y"]}, "model_policy": "required", "reasoning_effort": {"Planner": "high"}}
        for filename, text in self.agents:
            rendered = ra.render_agent(text, "local", options)
            if ra.agent_name(text) != "Planner":
                self.assertEqual(rendered, text, filename)
                continue
            self.assertEqual(body_raw(rendered), body_raw(text))
            before = {key: lines for key, lines in fm.blocks(front_of(text))}
            after = {key: lines for key, lines in fm.blocks(front_of(rendered))}
            self.assertEqual({key: lines for key, lines in after.items() if key in before}, before)  # nothing else changed
            self.assertEqual(list(after)[-3:], ["model", "model-policy", "reasoning-effort"])
            self.assertEqual(fm.get_list(front_of(rendered), "model"), ["gpt-x", "claude-y"])
            self.assertEqual(fm.get_value(front_of(rendered), "model-policy"), "required")
            self.assertEqual(fm.get_value(front_of(rendered), "reasoning-effort"), "high")
            self.assertIsNotNone(fm.get_block(front_of(rendered), "handoffs"))  # local keeps handoffs and tools
            self.assertEqual(fm.get_list(front_of(rendered), "tools"), fm.get_list(front_of(text), "tools"))
            self.assertEqual(ra.render_agent(rendered, "local", options), rendered)

    def test_single_model_is_a_scalar_and_one_item_lists_too(self):
        for models in ("gpt-x", ["gpt-x"], ("gpt-x",)):
            rendered = ra.render_agent(SAMPLE, "local", {"models": {"Planner": models}})
            self.assertIn("\nmodel: gpt-x\n", rendered)
            self.assertEqual(fm.get_value(front_of(rendered), "model"), "gpt-x")
        rendered = ra.render_agent(SAMPLE, "local", {"models": {"Planner": ["a", "b"]}})
        self.assertIn("\nmodel:\n  - a\n  - b\n", rendered)

    def test_policy_needs_a_model_and_effort_stands_alone(self):
        self.assertEqual(ra.render_agent(SAMPLE, "local", {"model_policy": "required"}), SAMPLE)
        rendered = ra.render_agent(SAMPLE, "local", {"model_policy": "required", "models": {"Planner": "m"}})
        self.assertEqual(fm.get_value(front_of(rendered), "model-policy"), "required")
        existing = SAMPLE.replace("user-invocable: true\n", "user-invocable: true\nmodel: old\n")
        rendered = ra.render_agent(existing, "local", {"model_policy": "preferred"})  # applies to an existing model
        self.assertEqual(fm.get_value(front_of(rendered), "model-policy"), "preferred")
        rendered = ra.render_agent(SAMPLE, "local", {"reasoning_effort": {"Planner": "low"}})
        self.assertEqual(fm.get_value(front_of(rendered), "reasoning-effort"), "low")
        self.assertIsNone(fm.get_block(front_of(rendered), "model"))
        rendered = ra.render_agent(SAMPLE, "local", {"reasoning_effort": {"Planner": " xhigh\n"}})  # surrounding whitespace is stripped
        self.assertEqual(fm.get_value(front_of(rendered), "reasoning-effort"), "xhigh")

    def test_existing_blocks_are_replaced_in_place(self):
        text = "---\nname: Planner\nmodel:\n  - old1\n  - old2\nmodel-policy: required\nreasoning-effort: low\ntools:\n  - read_file\n---\nbody\n"
        rendered = ra.render_agent(text, "local", {"models": {"Planner": "new"}, "model_policy": "preferred", "reasoning_effort": {"Planner": "high"}})
        self.assertEqual(rendered, "---\nname: Planner\nmodel: new\nmodel-policy: preferred\nreasoning-effort: high\ntools:\n  - read_file\n---\nbody\n")

    def test_wildcard_case_insensitive_names_and_precedence(self):
        text = SAMPLE.replace("name: Planner", "name: MCP Agent")
        rendered = ra.render_agent(text, "local", {"models": {"*": "all", "mcp agent": "specific"}})
        self.assertEqual(fm.get_value(front_of(rendered), "model"), "specific")
        rendered = ra.render_agent(text, "local", {"models": {"*": "all"}, "reasoning_effort": {"MCP AGENT": "medium"}})
        self.assertEqual(fm.get_value(front_of(rendered), "model"), "all")
        self.assertEqual(fm.get_value(front_of(rendered), "reasoning-effort"), "medium")
        self.assertEqual(ra.render_agent(SAMPLE, "local", {"models": {"Executor": "x"}}), SAMPLE)

    def test_copilot_combines_everything(self):
        options = {"with_hooks": True, "models": {"Planner": ["a", "b"]}, "model_policy": "required", "reasoning_effort": {"Planner": "high"}}
        rendered = ra.render_agent(SAMPLE, "copilot", options)
        self.assertEqual(keys_of(rendered), ["description", "name", "user-invocable", "tools", "model", "model-policy", "reasoning-effort", "hooks"])
        self.assertEqual(fm.get_list(front_of(rendered), "tools"), ["read", "search", "edit"])
        self.assertEqual(ra.render_agent(rendered, "copilot", options), rendered)

    def test_values_are_quoted_when_yaml_would_misread_them(self):
        cases = {
            "claude-sonnet-4.5": "claude-sonnet-4.5",
            "Claude Sonnet 4.5 (copilot)": "Claude Sonnet 4.5 (copilot)",
            "gpt-5": "gpt-5",
            "openai:gpt-5": "'openai:gpt-5'",
            "a #b": "'a #b'",
            "it's": "'it''s'",
            "true": "'true'",
            "Null": "'Null'",
            "4": "'4'",
            "1.5": "'1.5'",
            "[x]": "'[x]'",
            "-dash": "'-dash'",
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                rendered = ra.render_agent(SAMPLE, "local", {"models": {"Planner": value}})
                self.assertIn("\nmodel: %s\n" % expected, rendered)

    def test_invalid_options_are_value_errors(self):
        bad = (
            {"model_policy": "maybe"},
            {"models": {"Planner": []}},
            {"models": {"Planner": [""]}},
            {"models": {"Planner": [5]}},
            {"models": {"Planner": 5}},
            {"models": {"Planner": "a\nb"}},
            {"models": ["Planner"]},
            {"models": {"Planner": "a", "planner": "b"}},
            {"models": {" ": "a"}},
            {"reasoning_effort": {"Planner": ""}},
            {"reasoning_effort": {"Planner": "very high"}},
            {"reasoning_effort": {"Planner": "hi\ngh"}},
            {"reasoning_effort": {"Planner": None}},
            {"reasoning_effort": "high"},
        )
        for options in bad:
            with self.subTest(options=options):
                with self.assertRaises(ValueError):
                    ra.render_agent(SAMPLE, "local", options)
        with self.assertRaisesRegex(ValueError, "no YAML front matter"):
            ra.render_agent("plain text", "local", {"models": {"*": "m"}})

    def test_summary_lists_the_changed_keys(self):
        rendered = ra.render_agent(SAMPLE, "copilot", {"models": {"*": "m"}})
        self.assertEqual(ra.render_summary(SAMPLE, rendered), (True, ["argument-hint", "tools", "handoffs", "model"]))
        self.assertEqual(ra.render_summary(SAMPLE, SAMPLE), (False, []))


# ================================================================================ hooks.example.json / hooks_config_text

class HooksConfig(unittest.TestCase):
    def test_the_example_file_is_what_the_generator_produces_for_its_own_layout(self):
        text = EXAMPLE.read_text(encoding="utf-8")
        config = json.loads(text)
        match = re.search(r"python3 (\S+?)" + re.escape(GUARD_REL) + " ", config["hooks"]["preToolUse"][0]["bash"])
        self.assertIsNotNone(match)
        skills = match.group(1)  # the skills directory of the layout this copy lives in (the template: SK)
        self.assertEqual(to_lf(text), hooks_cmd.hooks_config_text(skills))
        self.assertEqual(config, hooks_cmd.hooks_config(skills))

    def test_shape_follows_the_documented_hooks_format(self):
        config = json.loads(hooks_cmd.hooks_config_text(".github/" + SK))
        self.assertEqual(sorted(config), ["hooks", "version"])
        self.assertEqual(config["version"], 1)
        self.assertEqual(list(config["hooks"]), ["preToolUse"])
        (entry,) = config["hooks"]["preToolUse"]
        self.assertEqual(sorted(entry), ["bash", "cwd", "powershell", "timeoutSec", "type"])
        self.assertEqual((entry["type"], entry["cwd"], entry["timeoutSec"]), ("command", ".", 10))
        script = ".github/" + GUARD_DEFAULT
        self.assertIn("python3 %s --event preToolUse --role any" % script, entry["bash"])
        self.assertIn("|| python %s --event preToolUse --role any" % script, entry["bash"])
        self.assertTrue(entry["bash"].endswith("|| echo '{}'"))
        self.assertTrue(entry["powershell"].startswith("python %s --event preToolUse --role any;" % script))
        self.assertTrue(entry["powershell"].endswith("exit 0"))
        self.assertIn("$LASTEXITCODE", entry["powershell"])
        self.assertTrue(hooks_cmd.hooks_config_text(SK).endswith("}\n"))

    def test_a_skills_dir_with_spaces_is_quoted_in_both_commands(self):
        entry = hooks_cmd.hooks_config("my " + SK)["hooks"]["preToolUse"][0]
        self.assertIn('python3 "my ' + GUARD_DEFAULT + '" --event', entry["bash"])
        self.assertIn('python "my ' + GUARD_DEFAULT + '" --event', entry["powershell"])

    @unittest.skipUnless(os.name == "nt" and shutil.which("powershell"), "needs Windows PowerShell")
    def test_the_powershell_command_runs_the_guard_and_fails_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(os.path.realpath(tmp))
            (repo / ".git").mkdir()
            script = repo / "skills" / "agent-workflow" / "hooks"
            script.mkdir(parents=True)
            shutil.copyfile(str(GUARD), str(script / "workflow_guard.py"))
            command = hooks_cmd.hooks_config("skills")["hooks"]["preToolUse"][0]["powershell"]
            payload = json.dumps({"cwd": str(repo), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}})
            system32 = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32")
            powershell = shutil.which("powershell")
            with_python = dict(os.environ, PATH=str(Path(sys.executable).parent) + os.pathsep + system32 + os.pathsep + os.path.dirname(powershell))
            without_python = dict(os.environ, PATH=system32 + os.pathsep + os.path.dirname(powershell))
            for env, expected_deny in ((with_python, True), (without_python, False)):
                proc = subprocess.run([powershell, "-NoProfile", "-Command", command], input=payload.encode("utf-8"),
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, cwd=str(repo), timeout=120)
                self.assertEqual(proc.returncode, 0, proc.stderr)
                output = json.loads(proc.stdout.decode("utf-8").strip())
                self.assertEqual(output.get("permissionDecision") == "deny", expected_deny, output)

    @unittest.skipUnless(os.name != "nt" and shutil.which("bash"), "needs bash")
    def test_the_bash_command_runs_the_guard_and_fails_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(os.path.realpath(tmp))
            (repo / ".git").mkdir()
            script = repo / "skills" / "agent-workflow" / "hooks"
            script.mkdir(parents=True)
            shutil.copyfile(str(GUARD), str(script / "workflow_guard.py"))
            shim = repo / "bin"
            shim.mkdir()
            (shim / "python3").write_text('#!/bin/sh\nexec "%s" "$@"\n' % sys.executable, encoding="utf-8")
            os.chmod(str(shim / "python3"), 0o755)
            command = hooks_cmd.hooks_config("skills")["hooks"]["preToolUse"][0]["bash"]
            payload = json.dumps({"cwd": str(repo), "toolName": "bash", "toolArgs": {"command": "python wf.py approve x"}})
            for path, expected_deny in ((str(shim) + ":/usr/bin:/bin", True), ("/nonexistent", False)):
                proc = subprocess.run([shutil.which("bash"), "-c", command], input=payload.encode("utf-8"), stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, env=dict(os.environ, PATH=path), cwd=str(repo), timeout=120)
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertEqual(json.loads(proc.stdout.decode("utf-8").strip()).get("permissionDecision") == "deny", expected_deny)


# ================================================================================ wf hooks install / status

class HooksInstall(TempCase):
    def project(self, guard=True, skills=".github/skills"):
        project = self.tmp / "proj"
        project.mkdir()
        if guard:
            path = project / skills / "agent-workflow" / "hooks"
            path.mkdir(parents=True)
            (path / "workflow_guard.py").write_text("# guard\n", encoding="utf-8")
        return project

    def test_dry_run_is_the_default_and_writes_nothing(self):
        project = self.project()
        code, out, error = run_cli("hooks", "install", "--target", str(project))
        self.assertEqual((code, error), (0, ""))
        self.assertIn("would create .github/hooks/agent-workflow.json", out)
        self.assertIn("dry run: nothing written", out)
        self.assertIn("human operation", out)
        self.assertIn(".github/skills/agent-workflow/hooks/workflow_guard.py", out)  # detected layout
        self.assertFalse((project / ".github" / "hooks").exists())

    def test_apply_writes_the_file_once_and_is_idempotent(self):
        project = self.project()
        code, out, _ = run_cli("hooks", "install", "--target", str(project), "--apply")
        self.assertEqual(code, 0)
        written = project / ".github" / "hooks" / "agent-workflow.json"
        self.assertEqual(written.read_bytes().decode("utf-8"), hooks_cmd.hooks_config_text(".github/skills"))
        self.assertIn("created .github/hooks/agent-workflow.json", out)
        code, out, _ = run_cli("hooks", "install", "--target", str(project), "--apply")
        self.assertEqual(code, 0)
        self.assertIn("already installed and up to date", out)
        written.write_bytes(to_crlf(written.read_text(encoding="utf-8")).encode("utf-8"))  # newline style does not matter
        self.assertIn("already installed", run_cli("hooks", "install", "--target", str(project), "--apply")[1])
        self.assertEqual(sorted(path.name for path in (project / ".github" / "hooks").iterdir()), ["agent-workflow.json"])

    def test_a_different_existing_file_is_never_overwritten(self):
        project = self.project()
        target = project / ".github" / "hooks"
        target.mkdir(parents=True)
        mine = '{"version": 1, "hooks": {}}\n'
        (target / "agent-workflow.json").write_text(mine, encoding="utf-8")
        for extra in ((), ("--apply",)):
            code, out, error = run_cli("hooks", "install", "--target", str(project), *extra)
            self.assertEqual(code, 2)
            self.assertIn("refusing to overwrite a different existing .github/hooks/agent-workflow.json", error)
        self.assertEqual((target / "agent-workflow.json").read_text(encoding="utf-8"), mine)

    def test_skills_dir_option_and_validation(self):
        project = self.project(guard=False)
        code, out, _ = run_cli("hooks", "install", "--target", str(project), "--skills-dir", "tools/skills", "--apply")
        self.assertEqual(code, 0)
        self.assertIn("WARNING: guard script not found", out)
        text = (project / ".github" / "hooks" / "agent-workflow.json").read_text(encoding="utf-8")
        self.assertIn("python3 tools/skills/agent-workflow/hooks/workflow_guard.py", text)
        for bad in ("../outside", "/abs/skills", "C:/abs/skills", "a/../../b"):
            code, _, error = run_cli("hooks", "install", "--target", str(project), "--skills-dir", bad)
            self.assertEqual(code, 2, bad)
            self.assertIn("relative path inside the project", error)
        code, _, error = run_cli("hooks", "install", "--target", str(project), "--skills-dir", ".")
        self.assertEqual(code, 2)
        self.assertIn("--skills-dir: skills_dir must name a directory", error)

    def test_target_errors_and_symlinks(self):
        code, _, error = run_cli("hooks", "install", "--target", str(self.tmp / "missing"))
        self.assertEqual(code, 2)
        self.assertIn("does not exist", error)
        project = self.project(guard=False)
        outside = self.tmp / "outside"
        outside.mkdir()
        if not make_dir_link(project / ".github", outside):
            self.skipTest("neither symlinks nor junctions are available")
        code, _, error = run_cli("hooks", "install", "--target", str(project), "--apply")
        self.assertEqual(code, 2)
        self.assertRegex(error, "symlink|escapes")
        self.assertEqual(list(outside.iterdir()), [])

    def test_the_default_target_is_the_project_of_the_working_directory(self):
        project = self.project()
        (project / "WORKFLOW_HANDOFFS").mkdir()
        sub = project / "src" / "deep"
        sub.mkdir(parents=True)
        code, out, _ = run_cli("hooks", "install", "--apply", cwd=sub)
        self.assertEqual(code, 0)
        self.assertTrue((project / ".github" / "hooks" / "agent-workflow.json").is_file())

    def test_skills_dir_detection(self):
        project = self.tmp / "detect"
        project.mkdir()
        self.assertEqual(hooks_cmd.detect_skills_dir(project), "skills")
        (project / "skills" / "agent-workflow").mkdir(parents=True)
        self.assertEqual(hooks_cmd.detect_skills_dir(project), "skills")
        guard = project / ".github" / "skills" / "agent-workflow" / "hooks"
        guard.mkdir(parents=True)
        (guard / "workflow_guard.py").write_text("x", encoding="utf-8")
        self.assertEqual(hooks_cmd.detect_skills_dir(project), ".github/skills")
        (project / ".agent-workflow").mkdir()
        (project / ".agent-workflow" / "install.json").write_text(json.dumps({"layout": {"skills": "custom/skills/"}}), encoding="utf-8")
        self.assertEqual(hooks_cmd.detect_skills_dir(project), "custom/skills")
        (project / ".agent-workflow" / "install.json").write_text("garbage", encoding="utf-8")
        self.assertEqual(hooks_cmd.detect_skills_dir(project), ".github/skills")


class HooksStatus(TempCase):
    def test_not_installed_is_informational(self):
        project = self.tmp / "p"
        project.mkdir()
        code, out, _ = run_cli("hooks", "status", "--target", str(project))
        self.assertEqual(code, 0)
        self.assertIn("not installed (opt-in", out)
        self.assertIn("guard script", out)
        self.assertIn("MISSING", out)
        self.assertIn("agent-scoped hooks: 0 of 0", out)
        self.assertIn("active steps      : none", out)
        self.assertIn("hook log          : none yet", out)

    def test_installed_customized_and_broken_configs(self):
        project = self.tmp / "p"
        (project / "skills" / "agent-workflow" / "hooks").mkdir(parents=True)
        (project / "skills" / "agent-workflow" / "hooks" / "workflow_guard.py").write_text("x", encoding="utf-8")
        run_cli("hooks", "install", "--target", str(project), "--apply")
        code, out, _ = run_cli("hooks", "status", "--target", str(project))
        self.assertEqual(code, 0)
        self.assertIn("installed, identical to the shipped template", out)
        self.assertIn("workflow_guard.py - present", out)
        config = project / ".github" / "hooks" / "agent-workflow.json"
        data = json.loads(config.read_text(encoding="utf-8"))
        data["hooks"]["preToolUse"][0]["timeoutSec"] = 5
        config.write_text(json.dumps(data), encoding="utf-8")
        self.assertIn("differs from the shipped template (customized?)", run_cli("hooks", "status", "--target", str(project))[1])
        config.write_text(json.dumps({"version": 1, "hooks": {"preToolUse": [{"type": "command", "bash": "echo hi"}]}}), encoding="utf-8")
        self.assertIn("does not run the agent-workflow guard", run_cli("hooks", "status", "--target", str(project))[1])
        config.write_text("{broken", encoding="utf-8")
        code, out, _ = run_cli("hooks", "status", "--target", str(project))
        self.assertEqual(code, 1)
        self.assertIn("UNREADABLE", out)

    def test_agents_markers_state_and_log_are_reported(self):
        project = self.tmp / "p"
        agents = project / ".github" / "agents"
        agents.mkdir(parents=True)
        (agents / "executor.agent.md").write_text(ra.render_agent("---\nname: Executor\n---\nbody\n", "copilot", {"with_hooks": True}), encoding="utf-8")
        (agents / "planner.agent.md").write_text("---\nname: Planner\n---\nbody\n", encoding="utf-8")
        task = project / "WORKFLOW_HANDOFFS" / "t1"
        task.mkdir(parents=True)
        (task / ".active-step.json").write_text(json.dumps({"step_id": "S2", "allowed_paths": []}), encoding="utf-8")
        state = project / ".agent-workflow"
        state.mkdir()
        (state / "hook-state.json").write_text(json.dumps({"schema": 1, "stop_blocks": {"t1/S2@x": 2}}), encoding="utf-8")
        (state / "hook.log").write_text("2026-01-01T00:00:00Z one\n2026-01-01T00:00:01Z two\n", encoding="utf-8")
        code, out, _ = run_cli("hooks", "status", "--target", str(project))
        self.assertEqual(code, 0)
        self.assertIn("agent-scoped hooks: 1 of 2 agent file(s) (Executor)", out)
        self.assertIn("active steps      : t1:S2", out)
        self.assertIn("stop-block counts : t1/S2@x=2", out)
        self.assertIn("hook log          : .agent-workflow/hook.log", out)
        self.assertIn("2026-01-01T00:00:01Z two", out)


# ================================================================================ wf render-agents

class RenderAgentsCommand(TempCase):
    def setUp(self):
        super().setUp()
        self.source = self.tmp / "agents"
        self.source.mkdir()
        self.cwd = self.tmp / "work"
        self.cwd.mkdir()
        self.agents = real_agents()
        if not self.agents:
            self.skipTest("no agents directory next to the skills directory")
        for filename, text in self.agents:
            (self.source / filename).write_bytes(text.encode("utf-8"))

    def digest(self, folder):
        return {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted(folder.iterdir())}

    def test_dry_run_copilot_prints_a_diff_summary_and_writes_nothing(self):
        before = self.digest(self.source)
        code, out, error = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), cwd=self.cwd)
        self.assertEqual((code, error), (0, ""))
        self.assertIn("render-agents: harness=copilot", out)
        self.assertIn("summary: 5 changed, 0 unchanged", out)
        self.assertIn("~ planner.agent.md (Planner): changed front matter: tools, handoffs", out)
        self.assertIn("~ executor.agent.md (Executor): changed front matter: argument-hint, tools", out)
        self.assertIn("~ mcp-agent.agent.md (MCP Agent): changed front matter: argument-hint\n", out)
        self.assertIn("--- planner.agent.md (source)", out)
        self.assertIn("+++ planner.agent.md (copilot)", out)
        self.assertIn("-  - read_file", out)
        self.assertIn("+  - read", out)
        self.assertIn("dry run: nothing written", out)
        self.assertEqual(self.digest(self.source), before)
        self.assertEqual(list(self.cwd.iterdir()), [])

    def test_dry_run_local_is_all_unchanged(self):
        code, out, _ = run_cli("render-agents", "--harness", "local", "--source", str(self.source), cwd=self.cwd)
        self.assertEqual(code, 0)
        self.assertEqual(out.count(": unchanged"), 5)
        self.assertIn("summary: 0 changed, 5 unchanged", out)
        self.assertNotIn("+++", out)

    def test_out_writes_the_rendered_files_and_never_touches_the_source(self):
        before = self.digest(self.source)
        out_dir = self.tmp / "rendered" / "nested"
        code, out, error = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--out", str(out_dir),
                                   "--with-hooks", "--skills-dir", ".github/skills", cwd=self.cwd)
        self.assertEqual((code, error), (0, ""))
        self.assertIn("wrote 5 file(s) to", out)
        self.assertNotIn("+++", out)  # no diffs when writing
        self.assertEqual(self.digest(self.source), before)
        self.assertEqual(sorted(path.name for path in out_dir.iterdir()), sorted(name for name, _ in self.agents))
        for filename, text in self.agents:
            expected = ra.render_agent(text, "copilot", {"with_hooks": True, "skills_dir": ".github/skills"})
            self.assertEqual((out_dir / filename).read_bytes(), expected.encode("utf-8"), filename)
        # running again over the same output is fine and stable
        code, _, _ = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--out", str(out_dir),
                             "--with-hooks", "--skills-dir", ".github/skills", cwd=self.cwd)
        self.assertEqual(code, 0)

    def test_local_out_copies_the_files_unchanged(self):
        out_dir = self.tmp / "copy"
        code, _, _ = run_cli("render-agents", "--harness", "local", "--source", str(self.source), "--out", str(out_dir), cwd=self.cwd)
        self.assertEqual(code, 0)
        self.assertEqual(self.digest(out_dir), self.digest(self.source))

    def test_out_must_differ_from_the_source(self):
        before = self.digest(self.source)
        for out in (str(self.source), str(self.source) + os.sep, str(self.source / ".." / "agents")):
            code, _, error = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--out", out, cwd=self.cwd)
            self.assertEqual(code, 2, out)
            self.assertIn("never overwritten", error)
        self.assertEqual(self.digest(self.source), before)

    def test_model_options_reach_the_rendered_files(self):
        code, out, _ = run_cli(
            "render-agents", "--harness", "local", "--source", str(self.source), "--model", "Planner=gpt-x,claude-y", "--model", "executor=gpt-z",
            "--model-policy", "required", "--reasoning-effort", "Planner=high", cwd=self.cwd)
        self.assertEqual(code, 0)
        self.assertIn("~ planner.agent.md (Planner): changed front matter: model, model-policy, reasoning-effort", out)
        self.assertIn("~ executor.agent.md (Executor): changed front matter: model, model-policy", out)
        self.assertEqual(out.count(": unchanged"), 3)
        self.assertIn("+model:", out)
        self.assertIn("+  - gpt-x", out)
        out_dir = self.tmp / "m"
        run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--out", str(out_dir),
                "--model", "*=gpt-x", "--reasoning-effort", "*=low", cwd=self.cwd)
        for filename, _ in self.agents:
            front = front_of((out_dir / filename).read_bytes().decode("utf-8"))
            self.assertEqual(fm.get_value(front, "model"), "gpt-x", filename)
            self.assertEqual(fm.get_value(front, "reasoning-effort"), "low", filename)

    def test_usage_errors(self):
        cases = (
            (("--harness", "copilot", "--model", "Plannr=x"), "no agent named 'Plannr'"),
            (("--harness", "copilot", "--reasoning-effort", "Nobody=high"), "no agent named 'Nobody'"),
            (("--harness", "copilot", "--model", "Planner"), "expects NAME=VALUE"),
            (("--harness", "copilot", "--model", "Planner="), "expects NAME=VALUE"),
            (("--harness", "copilot", "--model", "=x"), "expects NAME=VALUE"),
            (("--harness", "copilot", "--model", "Planner=a", "--model", "planner=b"), "lists agent 'planner' twice"),
            (("--harness", "copilot", "--model", "Planner=,"), "at least one model"),
            (("--harness", "copilot", "--reasoning-effort", "Planner=very high"), "invalid reasoning effort"),
            (("--harness", "copilot", "--skills-dir", "../x"), "relative path"),
        )
        for argv, fragment in cases:
            with self.subTest(argv=argv):
                code, out, error = run_cli("render-agents", "--source", str(self.source), *argv, cwd=self.cwd)
                self.assertEqual(code, 2)
                self.assertIn(fragment, error + out)
        code, _, error = run_cli("render-agents", "--harness", "local", "--source", str(self.tmp / "nope"), cwd=self.cwd)
        self.assertEqual(code, 2)
        self.assertIn("does not exist", error)
        empty = self.tmp / "empty"
        empty.mkdir()
        code, _, error = run_cli("render-agents", "--harness", "local", "--source", str(empty), cwd=self.cwd)
        self.assertEqual((code, "no *.agent.md files" in error), (2, True))

    def test_an_unknown_agent_blocks_copilot_rendering_without_writing(self):
        (self.source / "custom.agent.md").write_text("---\nname: Custom Thing\ndescription: d\n---\nbody\n", encoding="utf-8")
        out_dir = self.tmp / "partial"
        code, _, error = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--out", str(out_dir), cwd=self.cwd)
        self.assertEqual(code, 2)
        self.assertIn("custom.agent.md: unknown agent 'Custom Thing'", error)
        self.assertFalse(out_dir.exists())
        code, out, _ = run_cli("render-agents", "--harness", "local", "--source", str(self.source), cwd=self.cwd)
        self.assertEqual(code, 0)  # local needs no profile
        self.assertIn("= custom.agent.md (Custom Thing): unchanged", out)

    def test_with_hooks_is_ignored_with_a_warning_for_the_local_harness(self):
        code, out, _ = run_cli("render-agents", "--harness", "local", "--source", str(self.source), "--with-hooks", cwd=self.cwd)
        self.assertEqual(code, 0)
        self.assertIn("WARNING: --with-hooks has no effect with --harness local", out)
        self.assertIn("summary: 0 changed, 5 unchanged", out)
        code, out, _ = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--with-hooks", cwd=self.cwd)
        self.assertNotIn("WARNING", out)
        self.assertEqual(out.count("+hooks:"), 4)  # the MCP Agent has no guard role

    def test_an_unwritable_out_directory_is_a_clean_error(self):
        blocker = self.tmp / "afile"
        blocker.write_text("not a directory", encoding="utf-8")
        code, _, error = run_cli("render-agents", "--harness", "local", "--source", str(self.source), "--out", str(blocker), cwd=self.cwd)
        self.assertEqual(code, 2)
        self.assertIn("cannot write", error)
        self.assertEqual(blocker.read_text(encoding="utf-8"), "not a directory")

    def test_model_policy_without_any_model_is_flagged(self):
        code, out, _ = run_cli("render-agents", "--harness", "local", "--source", str(self.source), "--model-policy", "required", cwd=self.cwd)
        self.assertEqual(code, 0)
        self.assertIn("WARNING: --model-policy has no effect", out)

    def test_default_source_is_the_agents_directory_of_the_project(self):
        project = self.tmp / "proj"
        shutil.copytree(str(self.source), str(project / ".github" / "agents"))
        (project / "WORKFLOW_HANDOFFS").mkdir()
        code, out, _ = run_cli("render-agents", "--harness", "local", cwd=project)
        self.assertEqual(code, 0)
        self.assertIn(os.path.join(str(project), ".github", "agents"), out)
        shutil.copytree(str(self.source), str(project / "agents"))
        self.assertIn(os.path.join(str(project), "agents") + " ", run_cli("render-agents", "--harness", "local", cwd=project)[1])

    def test_skills_dir_is_detected_from_the_project_layout(self):
        project = self.tmp / "proj2"
        guard = project / ".github" / "skills" / "agent-workflow" / "hooks"
        guard.mkdir(parents=True)
        (guard / "workflow_guard.py").write_text("x", encoding="utf-8")
        (project / "WORKFLOW_HANDOFFS").mkdir()
        out_dir = self.tmp / "detected"
        code, _, _ = run_cli("render-agents", "--harness", "copilot", "--source", str(self.source), "--out", str(out_dir), "--with-hooks", cwd=project)
        self.assertEqual(code, 0)
        self.assertIn(".github/skills/agent-workflow/hooks/workflow_guard.py", (out_dir / "executor.agent.md").read_text(encoding="utf-8"))

    def test_hooks_command_without_an_action_prints_help(self):
        out = io.StringIO()
        parser = argparse.ArgumentParser(prog="wf")
        hooks_cmd.register(parser.add_subparsers(dest="command"))
        args = parser.parse_args(["hooks"])
        with contextlib.redirect_stdout(out):
            self.assertEqual(args.func(args), 2)
        self.assertIn("install", out.getvalue())
        self.assertIn("status", out.getvalue())

    def test_through_the_wf_command_line(self):
        if not WF.is_file():
            self.skipTest("wf.py is not available")
        environment = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
        proc = subprocess.run([sys.executable, str(WF), "render-agents", "--harness", "local", "--source", str(self.source)],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment, cwd=str(self.cwd), timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        self.assertIn("summary: 0 changed, 5 unchanged", proc.stdout.decode("utf-8"))
        proc = subprocess.run([sys.executable, str(WF), "hooks", "status", "--target", str(self.tmp)],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment, cwd=str(self.cwd), timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        self.assertIn("hooks status: target=", proc.stdout.decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
