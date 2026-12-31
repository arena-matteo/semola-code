"""Tests for the install engine: adopt, upgrade, rollback, uninstall, detect, doctor, adopt-task and manifest.

A synthetic template (built with ``build_manifest``) drives most scenarios; the key scenarios are repeated against the
real template when its ``MANIFEST.json`` exists (set WF_TEST_TEMPLATE_ROOT to test another checkout).

Path tokens are assembled at run time on purpose: this file is rendered when the skill is installed in another
layout, so it must not contain a literal category directory followed by a slash and a name.
"""
from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import types
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import wf  # noqa: E402
from wflib import inst_apply, inst_doctor, inst_plan, inst_scan, inst_state, inst_task  # noqa: E402
from wflib import install as engine  # noqa: E402
from wflib.common import WfError, normalized_sha256_bytes, sha256_bytes  # noqa: E402
from wflib.inst_blocks import remove_block, upsert_block  # noqa: E402
from wflib.layout import GITHUB, TEMPLATE, Layout, installed_path, render_bytes  # noqa: E402
from wflib.manifest import build_manifest, check_manifest, load_manifest, write_manifest  # noqa: E402

SK, AG, IN = "skills", "agents", "instructions"
CTX = "project-context" + ".md"
SKILL_DIR = Path(__file__).resolve().parents[1]
GIT = shutil.which("git")


def p(*parts: str) -> str:
    return "/".join(parts)


def _template_root():
    override = os.environ.get("WF_TEST_TEMPLATE_ROOT")
    if override:
        return Path(override)
    try:
        return Path(__file__).resolve().parents[3]
    except IndexError:
        return None


REAL_ROOT = _template_root()
HAS_REAL_TEMPLATE = bool(REAL_ROOT and (REAL_ROOT / "MANIFEST.json").is_file() and (REAL_ROOT / "VERSION").is_file())


def have_jsonschema() -> bool:
    return inst_doctor.jsonschema_version() is not None


def symlinks_work() -> bool:
    folder = Path(tempfile.mkdtemp(prefix="wf-sym-"))
    try:
        (folder / "a").write_text("x")
        os.symlink(str(folder / "a"), str(folder / "b"))
        return True
    except (OSError, NotImplementedError, AttributeError):
        return False
    finally:
        shutil.rmtree(str(folder), True)


CAN_SYMLINK = symlinks_work()


def _force_remove(function, path, _info):
    os.chmod(path, stat.S_IWRITE)
    function(path)


# --------------------------------------------------------------------------- synthetic template

def agent_text(name: str, note: str) -> str:
    return "\n".join([
        "---", "name: " + name, "description: " + note, "---", "",
        "Read " + p(SK, "agent-workflow", "SKILL.md") + " first.",
        "Run python " + p(SK, "agent-workflow", "validate_handoff.py") + " <plan> --check-files.",
        "Project context: " + CTX + ".",
        "Not a path: https://example.com/" + SK + "/page and ../" + p(SK, "x") + ".",
        "",
    ])


def skill_text(title: str, extra: str = "") -> str:
    return "\n".join([
        "# " + title, "", "Handoff schema: " + p(SK, "agent-workflow", "handoff.schema.json"), "See `" + p(SK, "prompter", "SKILL.md") + "`.",
        "Agents live in " + p(AG, "planner.agent.md") + ".", extra, "",
    ])


LEGACY_MARK = "LEGACY-MARK-1.5"


def legacy_files() -> dict:
    """The (pristine) files of the synthetic 1.5.2 release that matter for the install."""
    return {
        p(AG, "planner.agent.md"): agent_text("Planner", "v1 planner"),
        p(AG, "executor.agent.md"): agent_text("Executor", "v1 executor"),
        p(IN, "create-prompt.instructions.md"): "---\napplyTo: '**'\n---\nCreate prompts, see " + p(SK, "agent-workflow", "SKILL.md") + ".\n",
        p(SK, "agent-workflow", "SKILL.md"): skill_text("Workflow v1"),
        p(SK, "agent-workflow", "validate_handoff.py"): "# " + LEGACY_MARK + "\n# usage: python " + p(SK, "agent-workflow", "validate_handoff.py") + "\nprint('v1')\n",
        p(SK, "agent-workflow", "handoff.schema.json"): '{"title": "schema 1.0"}\n',
        p(SK, "promptizer", "prompter-system-instructions.md"): "# Promptizer instructions v1\n",
        p(SK, "context-budget-tracking", "SKILL.md"): skill_text("Budget v1"),
        p(SK, "approval-gate", "SKILL.md"): skill_text("Approval gate"),
        p(SK, "create-plan", "SKILL.md"): skill_text("Create plan"),
    }


def template_files(variant: int = 0) -> dict:
    """Files of the synthetic template; ``variant`` 1 simulates the next release (some files change, one is added)."""
    files = {
        p(AG, "planner.agent.md"): agent_text("Planner", "v2 planner" if variant == 0 else "v2.1 planner"),
        p(AG, "executor.agent.md"): agent_text("Executor", "v2 executor"),
        p(IN, "create-prompt.instructions.md"): legacy_files()[p(IN, "create-prompt.instructions.md")],
        p(SK, "agent-workflow", "SKILL.md"): skill_text("Workflow v2", "" if variant == 0 else "Release 2.1 note."),
        p(SK, "agent-workflow", "validate_handoff.py"): "# usage: python " + p(SK, "agent-workflow", "validate_handoff.py") + "\nprint('v2')\n",
        p(SK, "agent-workflow", "handoff.schema.json"): '{"title": "schema 1.0"}\n',
        p(SK, "agent-workflow", "wf.py"): "import os, sys\nprint('fake selftest')\nsys.exit(int(os.environ.get('FAKE_SELFTEST_RC', '0')))\n",
        p(SK, "agent-workflow", "wflib", "selftest.py"): "# marker: this build ships a selftest command\n",
        p(SK, "prompter", "SKILL.md"): skill_text("Prompter"),
        p(SK, "context-budget-tracking", "SKILL.md"): skill_text("Budget v2"),
        p(SK, "approval-gate", "SKILL.md"): skill_text("Approval gate"),
        p(SK, "create-plan", "SKILL.md"): skill_text("Create plan"),
        "README.md": "# Template\n\nStart with " + p(SK, "agent-workflow", "SKILL.md") + ".\n",
        "QUICKSTART.md": "# Quickstart\n",
        "project-context.example.md": "# Example context for " + p(SK, "agent-workflow", "SKILL.md") + "\n",
    }
    if variant:
        files[p(SK, "extra-tool", "SKILL.md")] = skill_text("Extra tool")
    return files


def known_versions(extra_obsolete=()) -> dict:
    legacy = legacy_files()
    managed = {rel: normalized_sha256_bytes(text.encode("utf-8")) for rel, text in legacy.items()}
    return {
        "schema": 1,
        "versions": {"1.5.2": {"archive": "legacy-1.5.2.zip", "files": managed}},
        "signatures": [
            {"version": "1.5.2", "label": "1.5.2", "all_of": [{"contains": {"path": p(SK, "agent-workflow", "validate_handoff.py"), "text": LEGACY_MARK}}]},
            {"version": "1.3.x", "label": "~1.3.x", "all_of": [{"exists": p(SK, "context-budget-tracking-v2", "SKILL.md")}]},
            {"version": "1.0.x", "label": "~1.0.x", "all_of": [{"exists": p(SK, "agent-workflow", "SKILL.md")}]},
        ],
        "obsolete": [
            {"path": p(SK, "context-budget-tracking-v2"), "since": "1.4.0", "kind": "skill", "reason": "merged into the budget skill"},
            {"path": p(SK, "promptizer"), "since": "2.0.0", "kind": "skill", "reason": "renamed to the prompter skill"},
            {"path": "COMPLETION_SUMMARY.md", "since": "1.4.0", "kind": "doc", "reason": "removed legacy summary"},
        ] + list(extra_obsolete),
    }


def crlf(text: str) -> bytes:
    return text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8")


def write_files(root: Path, files: dict, newline: str = "\r\n") -> None:
    for rel, content in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, bytes):
            path.write_bytes(content)
        else:
            text = content.replace("\r\n", "\n")
            path.write_bytes((text.replace("\n", newline) if newline != "\n" else text).encode("utf-8"))


def build_source(root: Path, version: str = "2.0.0", variant: int = 0, extra: dict = None, remove: tuple = ()) -> Path:
    """A complete synthetic template folder (CRLF files, history archive, MANIFEST.json)."""
    root.mkdir(parents=True, exist_ok=True)
    files = template_files(variant)
    files.update(extra or {})
    for rel in remove:
        files.pop(rel, None)
    files["VERSION"] = version + "\n"
    write_files(root, files)
    history = root / "history"
    history.mkdir(exist_ok=True)
    (history / "known-versions.json").write_text(json.dumps(known_versions(), indent=2), encoding="utf-8")
    with zipfile.ZipFile(str(history / "legacy-1.5.2.zip"), "w", zipfile.ZIP_DEFLATED) as archive:
        for rel, text in sorted(legacy_files().items()):
            info = zipfile.ZipInfo(rel, date_time=(1980, 1, 1, 0, 0, 0))
            archive.writestr(info, crlf(text))
    write_manifest(root)
    return root


def snapshot(root: Path, skip: tuple = ()) -> dict:
    """``{relative path: bytes}`` for files and ``{relative path: None}`` for directories.

    When the backup store is skipped, a state folder that holds nothing but backups is skipped too (it is what a
    rolled-back first install leaves behind).
    """
    result = {}
    base = str(root)
    for current, dirnames, filenames in os.walk(base):
        for name in dirnames:
            rel = (Path(current) / name).relative_to(root).as_posix()
            if not any(rel == item or rel.startswith(item + "/") for item in skip):
                result[rel] = None
        for name in filenames:
            rel = (Path(current) / name).relative_to(root).as_posix()
            if not any(rel == item or rel.startswith(item + "/") for item in skip):
                result[rel] = (Path(current) / name).read_bytes()
    if BACKUPS[0] in skip and ".agent-workflow" in result and not any(key.startswith(".agent-workflow/") for key in result):
        del result[".agent-workflow"]
    return result


BACKUPS = (".agent-workflow/backup",)


def run_cli(*argv: str):
    """Run ``wf.main`` in-process; returns ``(exit code, stdout, stderr)``."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = wf.main([str(item) for item in argv])
        except SystemExit as stop:
            code = stop.code if isinstance(stop.code, int) else 2
    return code, out.getvalue(), err.getvalue()


def cli_json(*argv: str):
    code, out, err = run_cli(*argv, "--json")
    return code, json.loads(out), err


def git_in(folder, *args: str) -> str:
    """Run git inside ``folder`` ignoring the user's global configuration."""
    completed = subprocess.run(
        ["git"] + list(args), cwd=str(folder), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
        env=dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull, GIT_CONFIG_NOSYSTEM="1"),
    )
    return completed.stdout.decode("utf-8")


class EngineCase(unittest.TestCase):
    """A fresh synthetic template (``self.src``) and an empty project (``self.target``) per test."""

    variant = 0

    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix="wf-inst-")).resolve()
        self.addCleanup(shutil.rmtree, str(self.base), False, _force_remove)
        # The optional render_agents / hooks modules belong to other components: neutral by default, faked where it matters.
        for name, value in (("load_agent_renderer", (None, "")), ("load_hooks_writer", (None, "hooks module unavailable"))):
            patcher = mock.patch.object(inst_plan, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.src = build_source(self.base / "template")
        self.target = self.base / "project"
        self.target.mkdir()

    # helpers
    def adopt(self, apply=True, **options):
        plan = engine.plan_adopt(self.src, self.target, options)
        journal = engine.apply_plan(plan) if apply else None
        return plan, journal

    def upgrade(self, src=None, apply=True, **options):
        plan = engine.plan_upgrade(src or self.src, self.target, options)
        journal = engine.apply_plan(plan) if apply else None
        return plan, journal

    def actions(self, plan, name=None):
        return {item.path: item for item in plan.actions if name is None or item.action == name}

    def names(self, plan):
        return {item.path: item.action for item in plan.actions}

    def read(self, rel):
        return (self.target / rel).read_bytes()

    def exists(self, rel):
        return (self.target / rel).exists()

    def put(self, rel, content, newline="\r\n"):
        write_files(self.target, {rel: content}, newline)

    def install_legacy(self, layout=TEMPLATE, newline="\r\n", rendered=False, only=None, modify=None):
        """Write the pristine 1.5.2 files (optionally rendered for ``layout``) into the project."""
        for rel, text in legacy_files().items():
            if only is not None and rel not in only:
                continue
            data = text.encode("utf-8")
            if rendered:
                data = render_bytes(rel, data, layout)
            write_files(self.target, {installed_path(rel, layout): data.decode("utf-8")}, newline)
        for rel, content in (modify or {}).items():
            self.put(installed_path(rel, layout), content, newline)

    def handoffs(self, files=None):
        data = files or {"WORKFLOW_HANDOFFS/old-task/notes.md": "keep me\r\n", "WORKFLOW_HANDOFFS/old-task/context/x.txt": "x"}
        write_files(self.target, data, "\r\n")
        return snapshot(self.target / "WORKFLOW_HANDOFFS")

    def project_data(self):
        write_files(self.target, {"src/app.py": "print('app')\n", "README.md": "# Project notes\n"})
        return {rel: data for rel, data in snapshot(self.target).items() if rel.startswith("src") or rel == "README.md"}

    def reset_target(self):
        shutil.rmtree(str(self.target), False, _force_remove)
        self.target.mkdir()

    def rendered_template(self, layout, src=None):
        """``{installed path: normalized sha}`` of every installable template file rendered for ``layout``."""
        src = src or self.src
        result = {}
        for entry in load_manifest(src)["files"]:
            if entry["install"]:
                data = render_bytes(entry["path"], (src / entry["path"]).read_bytes(), layout)
                result[installed_path(entry["path"], layout)] = normalized_sha256_bytes(data)
        return result

    def assert_installed_matches_template(self, layout, src=None):
        for rel, digest in self.rendered_template(layout, src).items():
            self.assertEqual(normalized_sha256_bytes(self.read(rel)), digest, rel)

    def state(self):
        return json.loads(self.read(".agent-workflow/install.json").decode("utf-8"))


# ===========================================================================
# 1-3, 15: adopt
# ===========================================================================

class AdoptTests(EngineCase):
    def test_adopt_into_an_empty_folder_then_again_is_all_noop(self):
        plan, journal = self.adopt()
        self.assertEqual(plan.exit_code, 0)
        self.assertEqual(journal.status, "complete")
        installed = [item.path for item in plan.actions if item.action == "add" and item.kind in ("agent", "instruction", "skill")]
        self.assertIn(p(".github", AG, "planner.agent.md"), installed)
        self.assertIn(p(".github", SK, "prompter", "SKILL.md"), installed)
        for item in installed:
            self.assertTrue(self.exists(item), item)
        for rel in (".agent-workflow/install.json", ".agent-workflow/base.zip", ".agent-workflow/discovery.json", ".agent-workflow/adoption-report.md",
                    p(".github", CTX)):
            self.assertTrue(self.exists(rel), rel)
        before = snapshot(self.target)
        plan, journal = self.adopt()
        self.assertEqual({item.action for item in plan.actions}, {"noop"})
        self.assertFalse(plan.has_changes)
        self.assertIsNone(journal.id)
        self.assertEqual(snapshot(self.target), before)  # no write, no backup, not even a journal

    def test_installed_files_are_rendered_for_the_layout_and_keep_crlf(self):
        self.adopt()
        text = self.read(p(".github", AG, "executor.agent.md")).decode("utf-8")
        self.assertIn(p(".github", SK, "agent-workflow", "validate_handoff.py"), text)
        self.assertIn("https://example.com/" + SK + "/page", text)  # URLs untouched
        self.assertIn(p(".github", CTX), text)
        self.assertIn("\r\n", text)
        self.assertNotIn("\n", text.replace("\r\n", ""))

    def test_template_layout_installs_identical_content(self):
        self.adopt(layout="template")
        for rel in (p(AG, "planner.agent.md"), p(SK, "agent-workflow", "SKILL.md"), p(IN, "create-prompt.instructions.md")):
            self.assertEqual(self.read(rel), (self.src / rel).read_bytes(), rel)
        self.assertTrue(self.exists(CTX))
        self.assertEqual(self.state()["layout"]["skills"], SK)

    def test_state_records_hashes_and_base_archive_round_trip(self):
        self.adopt()
        state = engine.load_state(self.target)
        self.assertEqual(state, self.state())
        self.assertEqual(state["schema"], 1)
        self.assertEqual(state["method_version"], "2.0.0")
        self.assertEqual(state["layout"], GITHUB.to_dict())
        self.assertEqual(state["harness"], "local")
        self.assertEqual(state["history"][0]["operation"], "adopt")
        self.assertIsNone(state["history"][0]["from"])
        self.assertTrue(state["history"][0]["backup"])
        record = state["files"][p(".github", SK, "agent-workflow", "SKILL.md")]
        template_sha = next(entry["sha256"] for entry in load_manifest(self.src)["files"] if entry["path"] == p(SK, "agent-workflow", "SKILL.md"))
        self.assertEqual(record["source"], p(SK, "agent-workflow", "SKILL.md"))
        self.assertEqual(record["sha256"], normalized_sha256_bytes(self.read(p(".github", SK, "agent-workflow", "SKILL.md"))))
        self.assertEqual(record["template_sha256"], template_sha)
        with zipfile.ZipFile(str(self.target / ".agent-workflow" / "base.zip")) as archive:
            self.assertEqual(sorted(archive.namelist()), sorted(state["files"]))
            for rel, info in state["files"].items():
                self.assertEqual(normalized_sha256_bytes(archive.read(rel)), info["sha256"], rel)

    def test_dry_run_writes_nothing(self):
        before = snapshot(self.target)
        plan, journal = self.adopt(apply=False)
        self.assertIsNone(journal)
        self.assertTrue(plan.has_changes)
        self.assertEqual(snapshot(self.target), before)
        code, out, _ = run_cli("adopt", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 0)
        self.assertIn("DRY-RUN", out)
        self.assertEqual(snapshot(self.target), before)

    def test_foreign_file_at_a_managed_path_is_never_overwritten(self):
        foreign = p(".github", AG, "planner.agent.md")
        self.put(foreign, "# my own planner\n")
        original = self.read(foreign)
        plan, _ = self.adopt()
        action = self.actions(plan)[foreign]
        self.assertEqual(action.action, "conflict-new")
        self.assertEqual(action.write_path, foreign + ".new")
        self.assertEqual(self.read(foreign), original)
        self.assertEqual(self.read(foreign + ".new"), render_bytes(p(AG, "planner.agent.md"), (self.src / AG / "planner.agent.md").read_bytes(), GITHUB))
        self.assertEqual(plan.exit_code, 1)
        self.assertTrue(any(foreign in item for item in plan.findings))
        record = self.state()["files"][foreign]  # tracked as customized: the base is what the template ships, not the foreign content
        self.assertEqual(record["sha256"], normalized_sha256_bytes(self.read(foreign + ".new")))
        self.assertNotEqual(record["sha256"], normalized_sha256_bytes(self.read(foreign)))
        again, journal = self.adopt()  # stable: the conflict stays open, nothing new to write
        self.assertEqual(self.names(again)[foreign], "conflict-new")
        self.assertIsNone(journal.id)
        self.assertEqual(self.read(foreign), original)
        uninstall = {item.path: item.action for item in engine.plan_uninstall(self.target).actions}
        self.assertEqual(uninstall[foreign], "keep-modified")  # never deleted by an uninstall

    def test_on_conflict_replace_overwrites_foreign_files_with_a_backup(self):
        foreign = p(".github", AG, "planner.agent.md")
        self.put(foreign, "# my own planner\n")
        original = self.read(foreign)
        plan, journal = self.adopt(on_conflict="replace")
        self.assertEqual(self.names(plan)[foreign], "replace-modified")
        self.assertNotEqual(self.read(foreign), original)
        self.assertEqual((journal.path / "files" / ".github" / AG / "planner.agent.md").read_bytes(), original)
        self.assertEqual(plan.exit_code, 0)

    def test_context_is_written_once_and_never_overwritten(self):
        self.adopt()
        context = p(".github", CTX)
        text = self.read(context).decode("utf-8")
        self.assertIn("## Facts (auto-detected, verify)", text)
        self.put(context, "my edited context\n")
        plan, _ = self.upgrade()
        self.assertEqual(self.read(context), b"my edited context\r\n")
        self.assertNotIn("context-create", {item.action for item in plan.actions})

    def test_existing_empty_context_is_respected(self):
        (self.target / ".github").mkdir()
        (self.target / ".github" / CTX).write_bytes(b"")
        plan, _ = self.adopt()
        self.assertEqual(self.names(plan)[p(".github", CTX)], "context-skip")
        self.assertEqual(self.read(p(".github", CTX)), b"")

    def test_discovery_files_are_written_once(self):
        self.put("package.json", json.dumps({"scripts": {"test": "jest"}}), "\n")
        self.adopt()
        discovery = json.loads(self.read(".agent-workflow/discovery.json").decode("utf-8"))
        self.assertEqual([stack["id"] for stack in discovery["stacks"]], ["node"])
        report = self.read(".agent-workflow/adoption-report.md").decode("utf-8")
        self.assertIn("# Adoption report", report)
        self.assertIn("in-flight artifacts untouched: 0 files", report)
        self.assertIn("npm test", self.read(p(".github", CTX)).decode("utf-8"))

    def test_project_files_are_never_touched(self):
        data = self.project_data()
        handoffs = self.handoffs()
        self.adopt()
        self.upgrade()
        now = snapshot(self.target)
        for rel, content in data.items():
            self.assertEqual(now[rel], content, rel)
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)

    def test_docs_install_under_the_state_folder_and_persist(self):
        plan, _ = self.adopt(with_docs=True)
        self.assertEqual(self.names(plan)[".agent-workflow/docs/README.md"], "add")
        self.assertNotIn(".agent-workflow/docs/project-context.example.md", self.names(plan))
        self.assertIn(p(".github", SK, "agent-workflow", "SKILL.md"), self.read(".agent-workflow/docs/README.md").decode("utf-8"))
        self.assertTrue(self.state()["options"]["with_docs"])
        plan, _ = self.upgrade()  # persisted option: still installed, nothing to do
        self.assertEqual({item.action for item in plan.actions}, {"noop"})

    def test_example_and_meta_files_are_not_installed(self):
        plan, _ = self.adopt(with_docs=True)
        installed = set(self.state()["files"])
        self.assertFalse(any(path.endswith("project-context.example.md") for path in installed))
        self.assertFalse(any(path in ("VERSION", "MANIFEST.json") for path in installed))
        self.assertFalse(self.exists("README.md"))

    def test_refuses_target_equal_to_or_inside_the_source(self):
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.src, {})
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.src / "skills", {})
        code, _, err = run_cli("adopt", "--source", self.src, "--target", self.src)
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)

    def test_missing_target_or_source_is_blocked(self):
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.base / "nope", {})
        with self.assertRaises(WfError):
            engine.plan_adopt(self.base / "nope", self.target, {})
        with self.assertRaises(WfError):
            engine.plan_adopt(self.base, self.target, {})  # not a template

    def test_stale_manifest_is_blocked(self):
        (self.src / AG / "planner.agent.md").write_bytes(b"changed after the manifest was written\n")
        with self.assertRaises(WfError) as raised:
            engine.plan_adopt(self.src, self.target, {})
        self.assertIn("manifest", str(raised.exception))
        self.assertFalse((self.target / ".github").exists())

    def test_adopt_on_a_legacy_install_uses_its_layout_and_recognises_pristine_files(self):
        self.install_legacy(TEMPLATE)
        plan, _ = self.adopt()
        self.assertEqual(plan.layout, TEMPLATE)
        self.assertEqual(self.names(plan)[p(AG, "planner.agent.md")], "replace")
        self.assertTrue(any("earlier install" in note for note in plan.notes))

    def test_adopt_keeps_customized_legacy_files_as_conflicts(self):
        self.install_legacy(TEMPLATE, modify={p(AG, "planner.agent.md"): agent_text("Planner", "my custom planner")})
        plan, _ = self.adopt()
        action = self.actions(plan)[p(AG, "planner.agent.md")]
        self.assertEqual(action.action, "conflict-new")  # adopt never assumes a modified file is ours
        self.assertIn(b"my custom planner", self.read(p(AG, "planner.agent.md")))

    def test_options_are_persisted_and_inherited(self):
        self.adopt(harness="copilot", model_policy="required", models={"Planner": ["m1", "m2"]}, reasoning_effort={"Planner": "high"})
        saved = self.state()
        self.assertEqual(saved["harness"], "copilot")
        self.assertEqual(saved["options"]["models"], {"Planner": ["m1", "m2"]})
        self.assertEqual(saved["options"]["model_policy"], "required")
        self.assertEqual(saved["options"]["reasoning_effort"], {"Planner": "high"})
        plan = engine.plan_upgrade(self.src, self.target, {})
        self.assertEqual(plan.harness, "copilot")
        self.assertEqual(plan.options["models"], {"Planner": ["m1", "m2"]})

    def test_invalid_option_values_are_blocked(self):
        for options in ({"harness": "vim"}, {"model_policy": "maybe"}, {"on_conflict": "explode"}, {"layout": "nope"}):
            with self.subTest(options=options):
                with self.assertRaises(WfError):
                    engine.plan_adopt(self.src, self.target, options)
        for argv in (["--model", "Planner"], ["--model", "=x"], ["--reasoning-effort", "Planner="]):
            with self.subTest(argv=argv):
                code, _, err = run_cli("adopt", "--source", self.src, "--target", self.target, *argv)
                self.assertEqual(code, 2)


class AgentRenderingTests(EngineCase):
    """``render_agent`` and ``hooks_config_text`` come from optional modules; fakes make the contract explicit."""

    @staticmethod
    def fake_renderer(text, harness, options):
        return text + "<!-- %s %s -->\r\n" % (harness, json.dumps(options, sort_keys=True))

    def test_agents_pass_through_the_renderer_and_the_recorded_hash_is_that_of_the_final_content(self):
        with mock.patch.object(inst_plan, "load_agent_renderer", return_value=(self.fake_renderer, "")):
            plan, _ = self.adopt(harness="copilot", models={"Planner": ["m1"]}, model_policy="preferred")
        path = p(".github", AG, "planner.agent.md")
        text = self.read(path).decode("utf-8")
        self.assertIn("<!-- copilot ", text)
        options = json.loads(text.rsplit("<!-- copilot ", 1)[1].split(" -->")[0])
        self.assertEqual(options["skills_dir"], p(".github", SK))
        self.assertEqual(options["models"], {"Planner": ["m1"]})
        self.assertEqual(options["model_policy"], "preferred")
        self.assertFalse(options["with_hooks"])
        self.assertEqual(self.state()["files"][path]["sha256"], normalized_sha256_bytes(self.read(path)))
        self.assertNotIn("<!-- copilot", self.read(p(".github", SK, "agent-workflow", "SKILL.md")).decode("utf-8"))  # only agents
        with mock.patch.object(inst_plan, "load_agent_renderer", return_value=(self.fake_renderer, "")):
            self.assertEqual(self.state()["harness"], "copilot")
            again = engine.plan_upgrade(self.src, self.target, {})
        self.assertEqual({item.action for item in again.actions}, {"noop"})

    def test_missing_renderer_installs_agents_unchanged_and_warns_when_it_matters(self):
        with mock.patch.object(inst_plan, "load_agent_renderer", return_value=(None, "render_agents module unavailable")):
            plan, _ = self.adopt(harness="copilot")
        self.assertEqual(self.read(p(".github", AG, "planner.agent.md")), render_bytes(
            p(AG, "planner.agent.md"), (self.src / AG / "planner.agent.md").read_bytes(), GITHUB))
        self.assertTrue(any("render_agents" in item for item in plan.warnings))

    def test_a_failing_renderer_blocks_before_anything_is_written(self):
        def boom(text, harness, options):
            raise ValueError("unknown agent")

        before = snapshot(self.target)
        with mock.patch.object(inst_plan, "load_agent_renderer", return_value=(boom, "")):
            with self.assertRaises(WfError) as raised:
                engine.plan_adopt(self.src, self.target, {"harness": "copilot"})
        self.assertIn("unknown agent", str(raised.exception))
        self.assertEqual(snapshot(self.target), before)

    def test_hooks_file_comes_from_hooks_config_text(self):
        seen = []

        def writer(skills_dir):
            seen.append(skills_dir)
            return json.dumps({"version": 1, "skills_dir": skills_dir}) + "\n"

        with mock.patch.object(inst_plan, "load_hooks_writer", return_value=(writer, "")):
            plan, _ = self.adopt(with_hooks=True)
        self.assertEqual(seen[0], p(".github", SK))
        self.assertEqual(json.loads(self.read(".github/hooks/agent-workflow.json").decode("utf-8"))["skills_dir"], p(".github", SK))
        self.assertIn(".github/hooks/agent-workflow.json", self.state()["files"])
        self.assertTrue(self.state()["options"]["with_hooks"])

    def test_hooks_without_the_module_is_reported(self):
        with mock.patch.object(inst_plan, "load_hooks_writer", return_value=(None, "hooks module unavailable")):
            plan, _ = self.adopt(with_hooks=True)
        self.assertFalse(self.exists(".github/hooks/agent-workflow.json"))
        self.assertTrue(any("hooks module unavailable" in item for item in plan.warnings))


class ManagedBlockTests(EngineCase):
    def test_link_instructions_only_touches_existing_files_and_is_idempotent(self):
        self.put("AGENTS.md", "# Rules\nBe nice.\n", "\n")
        original = self.read("AGENTS.md")
        plan, _ = self.adopt(link_instructions=["AGENTS.md", "CLAUDE.md"])
        self.assertFalse(self.exists("CLAUDE.md"))  # never created
        self.assertFalse(self.exists("copilot-instructions.md"))
        self.assertTrue(any("CLAUDE.md" in item and "does not exist" in item for item in plan.warnings))
        text = self.read("AGENTS.md").decode("utf-8")
        self.assertTrue(text.startswith("# Rules\nBe nice.\n"))
        self.assertIn("<!-- agent-workflow:begin -->", text)
        self.assertIn(p(".github", CTX), text)
        self.assertEqual(text.count("agent-workflow:begin"), 1)
        again, journal = self.adopt(link_instructions=["AGENTS.md"])
        self.assertIsNone(journal.id)
        self.assertEqual(self.names(again)["AGENTS.md"], "noop")
        self.assertIn("AGENTS.md", self.state()["blocks"])
        plan = engine.plan_uninstall(self.target)
        engine.apply_plan(plan)
        self.assertEqual(self.read("AGENTS.md"), original)  # the block and its separator are gone

    def test_blocks_keep_the_newline_style_of_the_file(self):
        self.put("AGENTS.md", "# Rules\nBe nice.\n", "\r\n")
        self.adopt(link_instructions=["AGENTS.md"])
        data = self.read("AGENTS.md")
        self.assertNotIn(b"\n", data.replace(b"\r\n", b""))
        self.assertTrue(data.startswith(b"# Rules\r\nBe nice.\r\n"))

    def test_gitignore_block_only_when_a_gitignore_exists(self):
        self.adopt()
        self.assertFalse(self.exists(".gitignore"))
        shutil.rmtree(str(self.target / ".github"))
        shutil.rmtree(str(self.target / ".agent-workflow"))
        self.put(".gitignore", "node_modules/\n", "\n")
        plan, _ = self.adopt()
        text = self.read(".gitignore").decode("utf-8")
        self.assertEqual(text, "node_modules/\n\n# agent-workflow:begin\n.agent-workflow/backup/\n# agent-workflow:end\n")
        self.assertEqual(self.names(plan)[".gitignore"], "block-update")
        self.assertIn(".gitignore", self.state()["blocks"])
        again, journal = self.adopt()
        self.assertIsNone(journal.id)

    def test_gitignore_that_already_ignores_the_backups_is_left_alone(self):
        self.put(".gitignore", ".agent-workflow/backup/\n", "\n")
        plan, _ = self.adopt()
        self.assertEqual(self.read(".gitignore"), b".agent-workflow/backup/\n")
        self.assertEqual(self.names(plan)[".gitignore"], "noop")

    def test_block_helpers_round_trip(self):
        for original in ("", "a\n", "a\r\nb\r\n", "a\n\nb\n", "no newline at the end"):
            with self.subTest(original=original):
                inserted = upsert_block(original, "<!-- b -->", "<!-- e -->", ["line"])
                self.assertEqual(upsert_block(inserted, "<!-- b -->", "<!-- e -->", ["line"]), inserted)
                removed, found = remove_block(inserted, "<!-- b -->", "<!-- e -->")
                self.assertTrue(found)
                self.assertEqual(removed.rstrip("\r\n"), original.rstrip("\r\n"))
        self.assertEqual(remove_block("plain", "<!-- b -->", "<!-- e -->"), ("plain", False))
        with self.assertRaises(WfError):
            upsert_block("x\n<!-- b -->\nno end\n", "<!-- b -->", "<!-- e -->", ["y"])

    def test_a_block_cannot_target_a_managed_or_protected_file(self):
        for rel in (".agent-workflow/install.json", "WORKFLOW_HANDOFFS/x.md", ".git/config", p(".github", AG, "planner.agent.md")):
            with self.subTest(rel=rel):
                with self.assertRaises(WfError):
                    engine.plan_adopt(self.src, self.target, {"link_instructions": [rel]})
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.target, {"link_instructions": [str(self.base / "outside.md")]})
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.target, {"link_instructions": ["../outside.md"]})


class ProbeTests(EngineCase):
    def command(self):
        return '"%s" -c "open(\'probe-ran.txt\', \'w\').write(\'ok\')"' % sys.executable

    def test_probes_run_only_with_apply_and_are_recorded(self):
        plan = engine.plan_adopt(self.src, self.target, {"probes": [self.command(), '"%s" -c "raise SystemExit(3)"' % sys.executable]})
        self.assertEqual([item["status"] for item in plan.probes], ["not-run", "not-run"])
        self.assertFalse(self.exists("probe-ran.txt"))  # a dry-run executes nothing
        engine.apply_plan(plan)
        self.assertEqual(self.read("probe-ran.txt"), b"ok")
        self.assertEqual([item["status"] for item in plan.probes], ["passed", "failed"])
        self.assertEqual(plan.probes[1]["exit_code"], 3)
        context = self.read(p(".github", CTX)).decode("utf-8")
        self.assertIn("baseline run passed", context)
        self.assertIn("baseline run failed, exit 3) <confirm>", context)
        report = self.read(".agent-workflow/adoption-report.md").decode("utf-8")
        self.assertIn("## Baseline probes", report)
        self.assertEqual(json.loads(self.read(".agent-workflow/discovery.json").decode("utf-8"))["probes"][0]["status"], "passed")


# ===========================================================================
# 4-6, 10-11: upgrade
# ===========================================================================

PLANNER = p(AG, "planner.agent.md")
EXECUTOR = p(AG, "executor.agent.md")
SKILL_MD = p(SK, "agent-workflow", "SKILL.md")
VALIDATOR = p(SK, "agent-workflow", "validate_handoff.py")
BUDGET = p(SK, "context-budget-tracking", "SKILL.md")
PROMPTIZER_OLD = p(SK, "promptizer", "prompter-system-instructions.md")
CREATE_PROMPT = p(IN, "create-prompt.instructions.md")
SCHEMA = p(SK, "agent-workflow", "handoff.schema.json")
UNCHANGED = (CREATE_PROMPT, SCHEMA, p(SK, "approval-gate", "SKILL.md"), p(SK, "create-plan", "SKILL.md"))
CHANGED = (PLANNER, EXECUTOR, SKILL_MD, VALIDATOR, BUDGET)


class LegacyUpgradeTests(EngineCase):
    def test_pristine_legacy_install_in_template_layout_crlf_and_lf(self):
        for newline in ("\r\n", "\n"):
            with self.subTest(newline=repr(newline)):
                self.reset_target()
                self.install_legacy(TEMPLATE, newline)
                handoffs = self.handoffs()
                data = self.project_data()
                before = snapshot(self.target)
                dry, _ = self.upgrade(apply=False)
                self.assertEqual(snapshot(self.target), before)  # a dry-run changes nothing
                self.assertEqual(dry.legacy["label"], "1.5.2")
                self.assertTrue(dry.legacy["exact"])
                self.assertEqual((dry.legacy["pristine"], dry.legacy["modified"], dry.legacy["missing"]), (10, 0, 0))
                plan, journal = self.upgrade()
                names = self.names(plan)
                for rel in CHANGED:
                    self.assertEqual(names[rel], "replace", rel)
                for rel in UNCHANGED:
                    self.assertEqual(names[rel], "noop", rel)
                for rel in (p(SK, "prompter", "SKILL.md"), p(SK, "agent-workflow", "wf.py")):
                    self.assertEqual(names[rel], "add", rel)
                self.assertEqual(names[PROMPTIZER_OLD], "remove-obsolete")
                self.assertFalse(self.exists(p(SK, "promptizer")))  # the emptied folder went too
                self.assertEqual(plan.exit_code, 0)
                self.assertEqual(journal.status, "complete")
                self.assert_installed_matches_template(TEMPLATE)
                self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)
                now = snapshot(self.target)
                for rel, content in data.items():
                    self.assertEqual(now[rel], content, rel)
                state = self.state()
                self.assertEqual(state["history"][-1]["operation"], "upgrade")
                self.assertEqual(state["history"][-1]["from"], "1.5.2")
                self.assertEqual(state["history"][-1]["to"], "2.0.0")
                self.assertEqual(state["layout"], TEMPLATE.to_dict())

    def test_pristine_legacy_install_in_github_layout_with_unrendered_or_rendered_copies(self):
        for label, rendered in (("raw copies", False), ("rendered copies", True)):
            with self.subTest(label):
                self.reset_target()
                self.install_legacy(GITHUB, "\r\n", rendered=rendered)
                handoffs = self.handoffs()
                plan, _ = self.upgrade()
                self.assertEqual(plan.layout, GITHUB)
                self.assertEqual(plan.legacy["layout_name"], "github")
                self.assertTrue(plan.legacy["exact"])
                names = self.names(plan)
                for rel in CHANGED:
                    self.assertEqual(names[installed_path(rel, GITHUB)], "replace", rel)
                self.assertEqual(names[installed_path(PROMPTIZER_OLD, GITHUB)], "remove-obsolete")
                self.assertEqual(plan.exit_code, 0)
                self.assert_installed_matches_template(GITHUB)
                self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)

    def test_a_mix_of_raw_and_rendered_legacy_copies_is_recognised(self):
        raw_set = {PLANNER, SKILL_MD, BUDGET}
        self.install_legacy(GITHUB, only=raw_set, rendered=False)
        self.install_legacy(GITHUB, only=set(legacy_files()) - raw_set, rendered=True)
        plan, _ = self.upgrade()
        self.assertEqual({item.action for item in plan.actions if item.kind in ("agent", "skill", "instruction")} - {"replace", "noop", "add", "remove-obsolete"}, set())
        self.assertEqual(plan.legacy["pristine"], 10)

    def test_customized_legacy_files_are_kept_or_flagged_using_the_known_base(self):
        self.install_legacy(TEMPLATE, modify={PLANNER: agent_text("Planner", "my planner"), CREATE_PROMPT: "custom instructions\n"})
        plan, journal = self.upgrade()
        self.assertTrue(plan.legacy["exact"])
        self.assertEqual((plan.legacy["pristine"], plan.legacy["modified"]), (8, 2))
        self.assertEqual(self.names(plan)[PLANNER], "conflict-new")   # modified locally and changed in the template
        self.assertEqual(self.names(plan)[CREATE_PROMPT], "keep")      # modified locally, template unchanged since 1.5.2
        self.assertEqual(self.names(plan)[EXECUTOR], "replace")
        self.assertEqual(plan.exit_code, 1)
        self.assertIn(b"my planner", self.read(PLANNER))
        self.assertEqual(self.read(CREATE_PROMPT), b"custom instructions\r\n")
        self.assertTrue(self.exists(PLANNER + ".new"))
        self.assertFalse(self.exists(CREATE_PROMPT + ".new"))
        self.assertIsNotNone(engine.load_state(self.target))

    def test_unknown_legacy_tree_is_replaced_with_backups_and_rolls_back_byte_identically(self):
        old = {rel: "old unknown content of " + rel + "\n" for rel in legacy_files()}
        old[p(SK, "context-budget-tracking-v2", "SKILL.md")] = "old v2 budget skill\n"
        self.reset_target()
        write_files(self.target, old)
        handoffs = self.handoffs()
        before = snapshot(self.target)
        plan, journal = self.upgrade(apply=False)
        self.assertFalse(plan.legacy["exact"])
        self.assertEqual(plan.legacy["label"], "~1.3.x (approx.)")
        self.assertEqual(plan.legacy["pristine"], 0)
        plan, journal = self.upgrade()
        names = self.names(plan)
        for rel in CHANGED + UNCHANGED:
            self.assertEqual(names[rel], "legacy-replace", rel)
        self.assertEqual(names[PROMPTIZER_OLD], "remove-obsolete")
        self.assertEqual(names[p(SK, "context-budget-tracking-v2", "SKILL.md")], "remove-obsolete")
        self.assertEqual(plan.exit_code, 0)
        self.assert_installed_matches_template(TEMPLATE)
        for rel in CHANGED + UNCHANGED + (PROMPTIZER_OLD,):
            self.assertEqual((journal.path / "files" / Path(*rel.split("/"))).read_bytes(), before[rel], rel)
        report = engine.rollback(self.target, apply=True)
        self.assertTrue(report.ok)
        self.assertEqual(snapshot(self.target, BACKUPS), before)
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)

    def test_unknown_legacy_with_on_conflict_keep_writes_sidecars_instead(self):
        old = {rel: "old unknown content of " + rel + "\n" for rel in legacy_files()}
        write_files(self.target, old)
        before = snapshot(self.target)
        plan, _ = self.upgrade(on_conflict="keep")
        for rel in CHANGED + UNCHANGED:
            self.assertEqual(self.names(plan)[rel], "conflict-new", rel)
            self.assertEqual(self.read(rel), before[rel], rel)
            self.assertTrue(self.exists(rel + ".new"), rel)
        self.assertEqual(plan.exit_code, 1)

    def test_obsolete_files_modified_by_the_user_are_kept_and_reported(self):
        self.install_legacy(TEMPLATE, modify={PROMPTIZER_OLD: "# my edited promptizer notes\n"})
        self.put("COMPLETION_SUMMARY.md", "# old summary\n")
        self.put(p(SK, "promptizer", "extra-notes.md"), "# a file we never shipped\n")
        plan, _ = self.upgrade()
        names = self.names(plan)
        self.assertEqual(names[PROMPTIZER_OLD], "keep-obsolete")
        self.assertEqual(names["COMPLETION_SUMMARY.md"], "keep-obsolete")
        self.assertEqual(names[p(SK, "promptizer", "extra-notes.md")], "remove-obsolete")  # unknown: removed with a backup
        self.assertEqual(self.read(PROMPTIZER_OLD), b"# my edited promptizer notes\r\n")
        self.assertTrue(self.exists("COMPLETION_SUMMARY.md"))  # documents are only ever reported
        self.assertTrue(self.exists(p(SK, "promptizer")))
        self.assertFalse(self.exists(p(SK, "promptizer", "extra-notes.md")))

    def test_obsolete_paths_are_ignored_when_there_is_no_earlier_install(self):
        own = p(".github", SK, "promptizer", "mine.md")
        self.put(own, "# my own skill that happens to share a name\n")
        self.put("COMPLETION_SUMMARY.md", "# not ours\n")
        plan, _ = self.adopt()
        self.assertNotIn(own, self.names(plan))
        self.assertNotIn("COMPLETION_SUMMARY.md", self.names(plan))
        self.assertTrue(self.exists(own))

    def test_a_current_template_file_is_never_treated_as_obsolete(self):
        extra = known_versions([{"path": p(SK, "prompter"), "since": "2.0.0", "kind": "skill", "reason": "bad entry"}])
        (self.src / "history" / "known-versions.json").write_text(json.dumps(extra), encoding="utf-8")
        write_manifest(self.src)
        self.install_legacy(TEMPLATE)
        current = p(SK, "prompter", "SKILL.md")
        write_files(self.target, {current: (self.src / current).read_bytes()})
        plan, _ = self.upgrade()
        self.assertEqual(self.names(plan)[current], "noop")
        self.assertTrue(self.exists(current))

    def test_upgrade_needs_an_existing_install(self):
        with self.assertRaises(WfError) as raised:
            engine.plan_upgrade(self.src, self.target, {})
        self.assertIn("wf adopt", str(raised.exception))
        code, _, err = run_cli("upgrade", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)
        self.assertFalse(self.exists(".agent-workflow"))

    def test_detect_reports_the_legacy_install_and_recommends_upgrade(self):
        self.install_legacy(TEMPLATE)
        report = engine.detect(self.target, self.src)
        self.assertFalse(report.installed)
        self.assertEqual(report.recommendation, "upgrade")
        self.assertEqual(report.legacy["label"], "1.5.2")
        self.assertEqual(report.files["pristine"], 10)
        empty = self.base / "empty"
        empty.mkdir()
        self.assertEqual(engine.detect(empty, self.src).recommendation, "adopt")


class StateUpgradeTests(EngineCase):
    def setUp(self):
        super().setUp()
        self.adopt()
        self.src2 = build_source(self.base / "template2", version="2.1.0", variant=1)

    def test_pristine_files_are_replaced_and_new_files_added(self):
        plan, journal = self.upgrade(self.src2)
        names = self.names(plan)
        github = lambda rel: installed_path(rel, GITHUB)  # noqa: E731
        self.assertEqual(names[github(PLANNER)], "replace")
        self.assertIn("the last install", self.actions(plan)[github(PLANNER)].reason)
        self.assertEqual(names[github(SKILL_MD)], "replace")
        self.assertEqual(names[github(p(SK, "extra-tool", "SKILL.md"))], "add")
        self.assertEqual(names[github(EXECUTOR)], "noop")
        self.assertEqual(plan.exit_code, 0)
        self.assert_installed_matches_template(GITHUB, self.src2)
        state = self.state()
        self.assertEqual(state["method_version"], "2.1.0")
        self.assertEqual([item["to"] for item in state["history"]], ["2.0.0", "2.1.0"])
        self.assertEqual(state["history"][1]["from"], "2.0.0")
        self.assertEqual(state["history"][1]["backup"], journal.id)
        self.assertEqual(state["installed_at"], state["history"][0]["at"])

    def test_modified_file_and_changed_template_gives_a_sidecar_then_replace_on_request(self):
        planner, executor = installed_path(PLANNER, GITHUB), installed_path(EXECUTOR, GITHUB)
        self.put(planner, self.read(planner).decode("utf-8") + "my local line\n")
        self.put(executor, self.read(executor).decode("utf-8") + "my executor rule\n")
        local_planner, local_executor = self.read(planner), self.read(executor)
        plan, _ = self.upgrade(self.src2)
        names = self.names(plan)
        self.assertEqual(names[planner], "conflict-new")
        self.assertEqual(names[executor], "keep")  # customized, template unchanged
        self.assertEqual(plan.exit_code, 1)
        self.assertEqual(self.read(planner), local_planner)
        self.assertEqual(self.read(executor), local_executor)
        rendered_new = render_bytes(PLANNER, (self.src2 / PLANNER).read_bytes(), GITHUB)
        self.assertEqual(self.read(planner + ".new"), rendered_new)
        self.assertEqual(self.state()["method_version"], "2.1.0")
        again, journal = self.upgrade(self.src2)  # the conflict stays open while the sidecar is there
        self.assertEqual(self.names(again)[planner], "conflict-new")
        self.assertEqual(again.exit_code, 1)
        self.assertIsNone(journal.id)
        replaced, journal = self.upgrade(self.src2, on_conflict="replace")
        self.assertEqual(self.names(replaced)[planner], "replace-modified")
        self.assertEqual(self.names(replaced)[executor], "keep")
        self.assertEqual(self.read(planner), rendered_new)
        self.assertEqual((journal.path / "files" / ".github" / AG / "planner.agent.md").read_bytes(), local_planner)
        self.assertEqual(replaced.exit_code, 0)
        self.assertEqual(self.read(executor), local_executor)

    def test_resolving_a_conflict_by_hand_ends_it(self):
        planner = installed_path(PLANNER, GITHUB)
        self.put(planner, self.read(planner).decode("utf-8") + "my local line\n")
        self.upgrade(self.src2)
        merged = self.read(planner) + b"merged from the new version\r\n"
        (self.target / planner).write_bytes(merged)
        (self.target / (planner + ".new")).unlink()
        plan, journal = self.upgrade(self.src2)
        self.assertEqual(self.names(plan)[planner], "keep")
        self.assertEqual(plan.exit_code, 0)
        self.assertIsNone(journal.id)
        self.assertEqual(self.read(planner), merged)

    def test_second_upgrade_uses_the_base_archive_not_the_legacy_guess(self):
        self.reset_target()
        old = {rel: "old unknown content of " + rel + "\n" for rel in legacy_files()}
        write_files(self.target, old)
        first, _ = self.upgrade()
        self.assertEqual(self.names(first)[PLANNER], "legacy-replace")
        skill = SKILL_MD
        self.put(skill, self.read(skill).decode("utf-8") + "my note\n")
        second, _ = self.upgrade(self.src2)
        names = self.names(second)
        self.assertEqual(names[PLANNER], "replace")  # true pristine detection through install.json
        self.assertEqual(names[skill], "conflict-new")  # never legacy-replace once a base is known
        self.assertNotIn("legacy-replace", names.values())

    def test_missing_base_archive_is_restored_without_guessing(self):
        (self.target / ".agent-workflow" / "base.zip").unlink()
        plan, _ = self.upgrade(self.src2)
        self.assertEqual(self.names(plan)[installed_path(PLANNER, GITHUB)], "replace")
        self.assertTrue(self.exists(".agent-workflow/base.zip"))
        again = engine.plan_upgrade(self.src2, self.target, {})
        self.assertFalse(again.has_changes)

    def test_backup_ids_are_unique_and_sortable_even_within_one_second(self):
        ids = [self.state()["history"][0]["backup"]]
        for src in (self.src2, build_source(self.base / "template3", version="2.2.0", variant=1, extra={p(SK, "more", "SKILL.md"): skill_text("More")})):
            ids.append(self.upgrade(src)[1].id)
        self.assertEqual(len(set(ids)), 3)
        self.assertEqual(ids, sorted(ids))
        for backup_id in ids:
            self.assertRegex(backup_id, r"^\d{8}T\d{6}Z$")
        self.assertEqual(engine.list_backups(self.target), ids)

    def test_layout_change_is_refused(self):
        with self.assertRaises(WfError):
            engine.plan_upgrade(self.src2, self.target, {"layout": "template"})
        engine.plan_upgrade(self.src2, self.target, {"layout": "github"})  # the same layout is fine

    def test_a_directory_in_the_way_blocks_the_plan(self):
        planner = installed_path(PLANNER, GITHUB)
        (self.target / planner).unlink()
        (self.target / planner).mkdir()
        with self.assertRaises(WfError):
            engine.plan_upgrade(self.src2, self.target, {})

    def test_files_dropped_from_the_template_stay_managed(self):
        src3 = build_source(self.base / "template3", version="2.1.0", variant=0, remove=(p(SK, "create-plan", "SKILL.md"),))
        plan, _ = self.upgrade(src3)
        dropped = installed_path(p(SK, "create-plan", "SKILL.md"), GITHUB)
        self.assertNotIn(dropped, self.names(plan))
        self.assertTrue(self.exists(dropped))
        self.assertIn(dropped, self.state()["files"])
        self.assertTrue(any(dropped in note for note in plan.notes))


@unittest.skipUnless(GIT, "git not available")
class MergeStrategyTests(EngineCase):
    def merge_setup(self, modified_line):
        self.adopt()
        src2 = build_source(self.base / "template2", version="2.1.0", variant=1)
        planner = installed_path(PLANNER, GITHUB)
        text = self.read(planner).decode("utf-8")
        self.put(planner, modified_line(text), "\r\n")
        return src2, planner

    def test_clean_merge_is_applied_and_keeps_the_file_newline_style(self):
        src2, planner = self.merge_setup(lambda text: text.replace("\r\n", "\n") + "My local rule.\n")
        plan, journal = self.upgrade(src2, on_conflict="merge")
        self.assertEqual(self.names(plan)[planner], "merge")
        merged = self.read(planner)
        self.assertIn(b"v2.1 planner", merged)
        self.assertIn(b"My local rule.", merged)
        self.assertNotIn(b"v2 planner\r", merged)
        self.assertEqual(merged.count(b"\r\n"), merged.count(b"\n"))
        self.assertEqual(plan.exit_code, 0)
        self.assertFalse(self.exists(planner + ".new"))
        self.assertTrue((journal.path / "files" / ".github" / AG / "planner.agent.md").is_file())
        template_sha = normalized_sha256_bytes(render_bytes(PLANNER, (src2 / PLANNER).read_bytes(), GITHUB))
        self.assertEqual(self.state()["files"][planner]["sha256"], template_sha)  # the base for the next upgrade is the template
        again = engine.plan_upgrade(src2, self.target, {})
        self.assertEqual(self.names(again)[planner], "keep")

    def test_overlapping_edits_fall_back_to_a_sidecar(self):
        src2, planner = self.merge_setup(lambda text: text.replace("description: v2 planner", "description: my planner"))
        before = self.read(planner)
        plan, _ = self.upgrade(src2, on_conflict="merge")
        self.assertEqual(self.names(plan)[planner], "conflict-new")
        self.assertIn("merge not possible", self.actions(plan)[planner].reason)
        self.assertEqual(self.read(planner), before)
        self.assertEqual(plan.exit_code, 1)

    def test_merge_of_a_legacy_file_uses_the_known_version_as_base(self):
        self.reset_target()
        self.install_legacy(TEMPLATE, modify={PLANNER: agent_text("Planner", "v1 planner") + "My legacy rule.\n"})
        plan, _ = self.upgrade(on_conflict="merge")
        self.assertEqual(self.names(plan)[PLANNER], "merge")
        merged = self.read(PLANNER)
        self.assertIn(b"v2 planner", merged)
        self.assertIn(b"My legacy rule.", merged)

    def test_merge_without_a_known_base_keeps_the_local_file(self):
        self.reset_target()
        write_files(self.target, {rel: "old unknown content of " + rel + "\n" for rel in legacy_files()})
        plan, _ = self.upgrade(on_conflict="merge")
        self.assertEqual(self.names(plan)[PLANNER], "conflict-new")
        self.assertEqual(self.read(PLANNER), b"old unknown content of " + PLANNER.encode("utf-8") + b"\r\n")


# ===========================================================================
# 7: rollback, 8: uninstall, 9: safety
# ===========================================================================

class RollbackTests(EngineCase):
    def test_rollback_after_adopt_restores_the_tree_byte_identically(self):
        self.put("AGENTS.md", "# Rules\n", "\n")
        self.put(".gitignore", "node_modules/\n", "\n")
        self.project_data()
        self.handoffs()
        before = snapshot(self.target)
        plan, journal = self.adopt(link_instructions=["AGENTS.md"])
        self.assertTrue(plan.has_changes)
        after = snapshot(self.target)
        dry = engine.rollback(self.target)
        self.assertTrue(dry.ok and not dry.applied)
        self.assertEqual(snapshot(self.target), after)  # a dry-run restores nothing
        report = engine.rollback(self.target, apply=True)
        self.assertTrue(report.applied)
        self.assertEqual(report.backup_id, journal.id)
        self.assertEqual(snapshot(self.target, BACKUPS), before)
        data = json.loads((journal.path / "journal.json").read_text(encoding="utf-8"))
        self.assertEqual(data["status"], "rolled-back")
        self.assertIn("rolled_back_at", data)
        with self.assertRaises(WfError):
            engine.rollback(self.target)  # nothing left to roll back
        with self.assertRaises(WfError):
            engine.rollback(self.target, journal.id)

    def test_rollback_after_upgrade_restores_legacy_files_and_removed_obsolete_files(self):
        self.install_legacy(TEMPLATE, "\n")
        self.put(".gitignore", "build/\n", "\n")
        self.project_data()
        self.handoffs()
        before = snapshot(self.target)
        plan, journal = self.upgrade()
        self.assertFalse(self.exists(PROMPTIZER_OLD))
        self.assertNotEqual(snapshot(self.target, BACKUPS), before)
        engine.rollback(self.target, apply=True)
        self.assertEqual(snapshot(self.target, BACKUPS), before)
        self.assertTrue(self.exists(PROMPTIZER_OLD))
        self.assertFalse(self.exists(".agent-workflow/install.json"))

    def test_rollback_chain_defaults_to_the_latest_and_accepts_an_id(self):
        _, first = self.adopt()
        after_adopt = snapshot(self.target, BACKUPS)
        src2 = build_source(self.base / "template2", version="2.1.0", variant=1)
        _, second = self.upgrade(src2)
        self.assertEqual(self.state()["method_version"], "2.1.0")
        refused = engine.rollback(self.target, first.id, apply=True)  # files changed by the later upgrade: wrong order
        self.assertFalse(refused.ok)
        self.assertIn(installed_path(PLANNER, GITHUB), [item["path"] for item in refused.refused])
        engine.rollback(self.target, apply=True)  # latest
        self.assertEqual(self.state()["method_version"], "2.0.0")
        self.assertEqual(snapshot(self.target, BACKUPS), after_adopt)
        report = engine.rollback(self.target, apply=True)  # now the adoption
        self.assertEqual(report.backup_id, first.id)
        self.assertFalse(self.exists(".github"))

    def test_rollback_refuses_when_files_changed_since_unless_forced(self):
        _, journal = self.adopt()
        planner = installed_path(PLANNER, GITHUB)
        self.put(planner, "my edit\n")
        edited = self.read(planner)
        before = snapshot(self.target)
        report = engine.rollback(self.target, apply=True)
        self.assertFalse(report.ok)
        self.assertEqual(report.exit_code, 2)
        self.assertEqual([item["path"] for item in report.refused], [planner])
        self.assertFalse(report.applied)
        self.assertEqual(snapshot(self.target), before)  # nothing at all was restored
        forced = engine.rollback(self.target, apply=True, force=True)
        self.assertTrue(forced.ok and forced.applied)
        self.assertFalse(self.exists(planner))
        self.assertEqual((journal.path / "pre-rollback" / ".github" / AG / "planner.agent.md").read_bytes(), edited)  # saved first

    def test_rollback_refuses_a_replaced_file_that_the_user_edited_again(self):
        self.install_legacy(TEMPLATE)
        _, journal = self.upgrade()
        self.put(PLANNER, "edited after the upgrade\n")
        report = engine.rollback(self.target)
        self.assertEqual([item["path"] for item in report.refused], [PLANNER])

    def test_a_damaged_backup_blocks_the_rollback(self):
        self.install_legacy(TEMPLATE)
        _, journal = self.upgrade()
        (journal.path / "files" / "agents" / "planner.agent.md").write_bytes(b"corrupted")
        with self.assertRaises(WfError) as raised:
            engine.rollback(self.target)
        self.assertIn("damaged", str(raised.exception))
        with self.assertRaises(WfError):
            engine.rollback(self.target, apply=True)

    def test_a_failure_while_applying_restores_the_previous_state(self):
        self.install_legacy(TEMPLATE)
        handoffs = self.handoffs()
        before = snapshot(self.target)
        plan = engine.plan_upgrade(self.src, self.target, {})
        real, failed = inst_apply.write_file, []

        def failing(path, data):
            if Path(path).name == "install.json" and "backup" not in Path(path).parts and not failed:
                failed.append(path)
                raise OSError("disk full")
            return real(path, data)

        with mock.patch.object(inst_apply, "write_file", failing):
            with self.assertRaises(WfError) as raised:
                engine.apply_plan(plan)
        self.assertIn("rolled back", str(raised.exception))
        self.assertEqual(snapshot(self.target, BACKUPS), before)  # files, removed obsolete files and folders all back
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)
        backup_id = engine.list_backups(self.target)[-1]
        status = json.loads((self.target / ".agent-workflow" / "backup" / backup_id / "journal.json").read_text(encoding="utf-8"))["status"]
        self.assertEqual(status, "failed")
        retry = engine.plan_upgrade(self.src, self.target, {})  # the target is usable again
        engine.apply_plan(retry)
        self.assert_installed_matches_template(TEMPLATE)

    def test_a_failure_during_a_first_adoption_removes_what_was_created(self):
        before = snapshot(self.target)
        plan = engine.plan_adopt(self.src, self.target, {})
        real, count = inst_apply.write_file, []

        def failing(path, data):
            if "backup" not in Path(path).parts:
                count.append(path)
                if len(count) == 5:
                    raise OSError("device not ready")
            return real(path, data)

        with mock.patch.object(inst_apply, "write_file", failing):
            with self.assertRaises(WfError):
                engine.apply_plan(plan)
        self.assertEqual(snapshot(self.target, BACKUPS), before)

    def test_load_journal_validates_its_input(self):
        _, journal = self.adopt()
        path = journal.path / "journal.json"
        original = json.loads(path.read_text(encoding="utf-8"))
        bad_entries = [
            {"path": "../outside.txt"}, {"path": "/abs/file"}, {"path": "WORKFLOW_HANDOFFS/x.json"}, {"path": ".git/config"},
            {"path": "C:/Windows/x"}, {"op": "explode"}, {"backup": "../../escape"}, {"after": {"sha256": "nothex"}},
        ]
        for change in bad_entries:
            with self.subTest(change=change):
                data = json.loads(json.dumps(original))
                data["entries"][0].update(change)
                path.write_text(json.dumps(data), encoding="utf-8")
                with self.assertRaises(WfError):
                    engine.rollback(self.target)
        for backup_id in ("..", "../x", "a/b", ""):
            with self.subTest(backup_id=backup_id):
                with self.assertRaises(WfError):
                    engine.rollback(self.target, backup_id)
        path.write_text(json.dumps(original), encoding="utf-8")
        self.assertTrue(engine.rollback(self.target).ok)


class UninstallTests(EngineCase):
    def test_uninstall_keeps_modified_files_and_all_project_data(self):
        self.put("AGENTS.md", "# Rules\n", "\n")
        self.put(".gitignore", "build/\n", "\n")
        data = self.project_data()
        handoffs = self.handoffs()
        self.adopt(link_instructions=["AGENTS.md"], with_docs=True)
        skill = installed_path(SKILL_MD, GITHUB)
        self.put(skill, self.read(skill).decode("utf-8") + "my note\n")
        context = p(".github", CTX)
        self.put(context, "my project context\n")
        before = snapshot(self.target)
        dry = engine.plan_uninstall(self.target)
        names = {item.path: item.action for item in dry.actions}
        self.assertEqual(names[skill], "keep-modified")
        self.assertEqual(names[installed_path(PLANNER, GITHUB)], "remove")
        self.assertEqual(names["AGENTS.md"], "block-remove")
        self.assertEqual(names[".gitignore"], "block-remove")
        self.assertEqual(names[".agent-workflow/install.json"], "remove")
        self.assertEqual(snapshot(self.target), before)
        self.assertEqual(run_cli("uninstall", "--target", self.target)[0], 0)
        self.assertEqual(snapshot(self.target), before)
        journal = engine.apply_plan(dry)
        self.assertEqual(journal.status, "complete")
        self.assertIn(b"my note", self.read(skill))
        self.assertFalse(self.exists(installed_path(PLANNER, GITHUB)))
        self.assertFalse(self.exists(p(".github", AG)))           # emptied managed folders are removed ...
        self.assertTrue(self.exists(p(".github", SK, "agent-workflow")))  # ... a folder that still holds a kept file is not
        self.assertFalse(self.exists(p(".github", SK, "prompter")))
        self.assertEqual(self.read(context), b"my project context\r\n")
        self.assertEqual(self.read("AGENTS.md"), b"# Rules\n")
        self.assertEqual(self.read(".gitignore"), b"build/\n")
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)
        now = snapshot(self.target)
        for rel, content in data.items():
            self.assertEqual(now[rel], content, rel)
        self.assertFalse(self.exists(".agent-workflow/install.json"))
        self.assertFalse(self.exists(".agent-workflow/base.zip"))
        self.assertFalse(self.exists(".agent-workflow/docs"))
        self.assertTrue(self.exists(".agent-workflow/backup"))  # backups are never removed
        self.assertTrue(self.exists(".agent-workflow/discovery.json"))

    def test_uninstall_can_be_rolled_back(self):
        self.adopt()
        before = snapshot(self.target, BACKUPS)
        engine.apply_plan(engine.plan_uninstall(self.target))
        self.assertFalse(self.exists(".github/agents"))
        report = engine.rollback(self.target, apply=True)
        self.assertTrue(report.ok)
        self.assertEqual(snapshot(self.target, BACKUPS), before)

    def test_uninstall_of_a_clean_adoption_leaves_no_method_files_behind(self):
        self.adopt()
        engine.apply_plan(engine.plan_uninstall(self.target))
        leftovers = [rel for rel, data in snapshot(self.target, BACKUPS).items() if data is not None]
        self.assertEqual(sorted(leftovers), sorted([".agent-workflow/adoption-report.md", ".agent-workflow/discovery.json", ".github/project-context.md"]))

    def test_uninstall_without_an_install_is_blocked(self):
        with self.assertRaises(WfError):
            engine.plan_uninstall(self.target)
        code, _, err = run_cli("uninstall", "--target", self.target)
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)

    def test_uninstall_refuses_a_tampered_state_file(self):
        self.adopt()
        state = self.state()
        state["files"]["src/app.py"] = {"source": None, "sha256": "0" * 64}
        (self.target / ".agent-workflow" / "install.json").write_text(json.dumps(state), encoding="utf-8")
        self.put("src/app.py", "precious\n")
        with self.assertRaises(WfError):
            engine.plan_uninstall(self.target)
        self.assertEqual(self.read("src/app.py"), b"precious\r\n")


class SafetyTests(EngineCase):
    def tamper_manifest(self, change):
        path = self.src / "MANIFEST.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        change(data)
        path.write_text(json.dumps(data), encoding="utf-8")

    def test_manifest_paths_are_validated(self):
        good = {"path": p(SK, "x", "SKILL.md"), "role": "skill", "install": True, "sha256": "0" * 64, "bytes": 1}
        cases = {
            "parent traversal": dict(good, path=p(SK, "..", "..", "evil.md")),
            "leading traversal": dict(good, path="../evil.md"),
            "absolute": dict(good, path="/etc/passwd"),
            "drive letter": dict(good, path="C:/Windows/evil.md"),
            "backslashes": dict(good, path=SK + "\\x\\SKILL.md"),
            "role outside its folder": dict(good, role="agent", path=p(SK, "x", "a.agent.md")),
            "install flag mismatch": dict(good, install=False),
            "unknown role": dict(good, role="wizard"),
            "bad digest": dict(good, sha256="xyz"),
        }
        for label, entry in cases.items():
            with self.subTest(label):
                self.tamper_manifest(lambda data: data["files"].append(entry))
                with self.assertRaises(WfError):
                    inst_state.load_source(self.src)
                self.src = build_source(self.base / "template")  # fresh manifest for the next case
        self.tamper_manifest(lambda data: data["files"].append(dict(data["files"][0])))
        with self.assertRaises(WfError):
            inst_state.load_source(self.src)  # duplicate path
        self.assertFalse((self.target / "evil.md").exists())

    def test_manifest_obsolete_paths_are_validated(self):
        self.tamper_manifest(lambda data: data["obsolete"].append({"path": "../precious", "since": "1.0.0", "kind": "skill", "reason": "x"}))
        with self.assertRaises(WfError):
            inst_state.load_source(self.src)

    def test_manifest_with_the_wrong_version_or_schema_is_blocked(self):
        self.tamper_manifest(lambda data: data.update(method_version="9.9.9"))
        with self.assertRaises(WfError):
            inst_state.load_source(self.src)
        self.src = build_source(self.base / "template")
        self.tamper_manifest(lambda data: data.update(manifest_version=7))
        with self.assertRaises(WfError):
            inst_state.load_source(self.src)

    def test_state_paths_outside_the_managed_folders_are_refused(self):
        self.adopt()
        good = self.state()
        for bad in ("src/app.py", "../outside.md", "WORKFLOW_HANDOFFS/x.json", ".git/config", p(".github", CTX), "README.md"):
            with self.subTest(bad=bad):
                state = json.loads(json.dumps(good))
                state["files"][bad] = {"source": None, "sha256": "0" * 64}
                (self.target / ".agent-workflow" / "install.json").write_text(json.dumps(state), encoding="utf-8")
                with self.assertRaises(WfError):
                    engine.load_state(self.target)
                with self.assertRaises(WfError):
                    engine.plan_upgrade(self.src, self.target, {})
        (self.target / ".agent-workflow" / "install.json").write_text(json.dumps(good), encoding="utf-8")
        self.assertEqual(engine.load_state(self.target), good)
        (self.target / ".agent-workflow" / "install.json").write_text("{not json", encoding="utf-8")
        with self.assertRaises(WfError):
            engine.load_state(self.target)

    def test_task_slugs_cannot_escape_workflow_handoffs(self):
        for slug in ("../evil", "..", "a/b", "a\\b", ".hidden", "", "x" * 65, "a..b", "/abs"):
            with self.subTest(slug=slug):
                with self.assertRaises(WfError):
                    engine.adopt_task(self.target, slug)
        self.assertFalse((self.target / "WORKFLOW_HANDOFFS").exists())
        self.assertFalse((self.base / "evil").exists())

    def test_protected_destinations_are_refused(self):
        for rel in ("WORKFLOW_HANDOFFS/x.json", "workflow_handoffs/x.json", ".git/HEAD", ".agent-workflow/backup/20200101T000000Z/files/x"):
            with self.subTest(rel=rel):
                with self.assertRaises(WfError):
                    inst_plan.guard_destination(rel)
        self.assertEqual(inst_plan.guard_destination(".github/agents/x.md"), ".github/agents/x.md")

    @unittest.skipUnless(CAN_SYMLINK, "symbolic links are not available here")
    def test_a_symlinked_file_destination_is_refused(self):
        outside = self.base / "outside.md"
        outside.write_text("outside content\n")
        link = self.target / ".github" / "agents" / "planner.agent.md"
        link.parent.mkdir(parents=True)
        os.symlink(str(outside), str(link))
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.target, {})
        self.assertEqual(outside.read_text(), "outside content\n")
        self.assertFalse((self.target / ".agent-workflow").exists())

    def link_directory(self, link, destination):
        try:
            os.symlink(str(destination), str(link), target_is_directory=True)
            return True
        except (OSError, NotImplementedError, AttributeError):
            pass
        if os.name == "nt":  # a junction needs no privilege
            result = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(destination)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            return result.returncode == 0
        return False

    def test_a_linked_directory_destination_is_refused(self):
        outside = self.base / "outside"
        outside.mkdir()
        if not self.link_directory(self.target / ".github", outside):
            self.skipTest("cannot create directory links here")
        with self.assertRaises(WfError):
            engine.plan_adopt(self.src, self.target, {})
        self.assertEqual(list(outside.iterdir()), [])

    def test_a_directory_replaced_by_a_link_after_planning_is_refused_at_apply_time(self):
        outside = self.base / "outside"
        outside.mkdir()
        plan = engine.plan_adopt(self.src, self.target, {})
        if not self.link_directory(self.target / ".github", outside):
            self.skipTest("cannot create directory links here")
        with self.assertRaises(WfError):
            engine.apply_plan(plan)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse((self.target / ".agent-workflow" / "install.json").exists())

    def test_a_stale_plan_is_refused_before_anything_is_written(self):
        plan = engine.plan_adopt(self.src, self.target, {})
        racing = self.target / ".github" / "agents" / "planner.agent.md"
        racing.parent.mkdir(parents=True)
        racing.write_bytes(b"appeared after the plan\n")
        before = snapshot(self.target)
        with self.assertRaises(WfError) as raised:
            engine.apply_plan(plan)
        self.assertIn("since the plan", str(raised.exception))
        self.assertEqual(snapshot(self.target), before)
        self.install_legacy(TEMPLATE)
        stale = engine.plan_upgrade(self.src, self.target, {})
        self.put(PLANNER, "changed after the plan\n")
        with self.assertRaises(WfError):
            engine.apply_plan(stale)
        self.assertFalse(self.exists(".agent-workflow/backup"))

    def test_every_operation_leaves_workflow_handoffs_byte_identical(self):
        handoffs = self.handoffs()
        src2 = build_source(self.base / "template2", version="2.1.0", variant=1)
        engine.apply_plan(engine.plan_adopt(self.src, self.target, {}))
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)
        engine.apply_plan(engine.plan_upgrade(src2, self.target, {}))
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)
        engine.apply_plan(engine.plan_uninstall(self.target))
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)
        engine.rollback(self.target, apply=True)
        engine.rollback(self.target, apply=True)
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)

    def test_dry_runs_write_nothing_anywhere(self):
        self.install_legacy(TEMPLATE)
        self.handoffs()
        self.upgrade()
        src2 = build_source(self.base / "template2", version="2.1.0", variant=1)
        before = snapshot(self.target)
        commands = [
            ("adopt", "--source", self.src), ("upgrade", "--source", src2), ("uninstall",), ("rollback",),
            ("detect", "--source", self.src), ("doctor",),
        ]
        for command in commands:
            with self.subTest(command=command[0]):
                run_cli(*command, "--target", self.target)
                self.assertEqual(snapshot(self.target), before)
        run_cli("manifest", "--check", "--source", self.src)
        run_cli("manifest", "--source", self.src)
        self.assertEqual(snapshot(self.target), before)


# ===========================================================================
# custom layouts: any AI tool's conventions without code changes
# ===========================================================================

CLAUDE = Layout(".claude/" + AG, ".claude/" + IN, ".claude/" + SK, ".claude/" + CTX)


def claude_options(**changes):
    options = {"agents_dir": CLAUDE.agents, "instructions_dir": CLAUDE.instructions, "skills_dir": CLAUDE.skills, "context_file": CLAUDE.context}
    options.update(changes)
    return options


class CustomLayoutTests(EngineCase):
    def test_adopt_installs_into_the_named_locations_and_renders_for_them(self):
        plan, journal = self.adopt(**claude_options())
        self.assertEqual(plan.layout, CLAUDE)
        self.assertEqual(plan.layout.name, "custom")
        for rel in (p(".claude", AG, "planner.agent.md"), p(".claude", IN, "create-prompt.instructions.md"),
                    p(".claude", SK, "agent-workflow", "SKILL.md"), p(".claude", CTX)):
            self.assertTrue(self.exists(rel), rel)
        for rel in (".github", AG, IN, SK, CTX):
            self.assertFalse(self.exists(rel), rel)
        text = self.read(p(".claude", AG, "executor.agent.md")).decode("utf-8")
        self.assertIn(p(".claude", SK, "agent-workflow", "validate_handoff.py"), text)
        self.assertIn(p(".claude", CTX), text)
        self.assertIn("https://example.com/" + SK + "/page", text)  # URLs stay untouched
        self.assert_installed_matches_template(CLAUDE)
        self.assertEqual(self.state()["layout"], CLAUDE.to_dict())  # persisted in install.json
        self.assertEqual(engine.load_state(self.target)["layout"], CLAUDE.to_dict())
        context = self.read(p(".claude", CTX)).decode("utf-8")
        self.assertIn("`%s`" % CLAUDE.agents, context)
        self.assertIn(CLAUDE.skills + "/agent-workflow/SKILL.md", context)
        self.assertEqual(plan.to_dict()["layout_name"], "custom")

    def test_a_second_adopt_and_an_upgrade_without_options_keep_the_persisted_layout(self):
        self.adopt(**claude_options())
        before = snapshot(self.target)
        again, journal = self.adopt(**claude_options())
        self.assertEqual({item.action for item in again.actions}, {"noop"})
        self.assertIsNone(journal.id)
        plan, journal = self.upgrade()
        self.assertEqual(plan.layout, CLAUDE)
        self.assertIsNone(journal.id)
        self.assertEqual(snapshot(self.target), before)

    def test_unnamed_locations_come_from_the_preset_or_the_default(self):
        plan = engine.plan_adopt(self.src, self.target, {"skills_dir": "ai/" + SK})
        self.assertEqual(plan.layout.to_dict(), {"agents": p(".github", AG), "instructions": p(".github", IN), "skills": "ai/" + SK, "context": p(".github", CTX)})
        plan = engine.plan_adopt(self.src, self.target, {"layout": "template", "agents_dir": "ai/" + AG})
        self.assertEqual(plan.layout.to_dict(), {"agents": "ai/" + AG, "instructions": IN, "skills": SK, "context": CTX})
        self.assertEqual(plan.layout.name, "custom")
        self.assertEqual(engine.plan_adopt(self.src, self.target, {"agents_dir": p(".github", AG)}).layout, GITHUB)  # equal to a preset

    def test_invalid_locations_are_blocked_before_anything_is_written(self):
        cases = {
            "outside": ({"agents_dir": "../outside"}, "--agents-dir"),
            "absolute": ({"skills_dir": "/abs/" + SK}, "--skills-dir"),
            "drive letter": ({"skills_dir": "C:/" + SK}, "--skills-dir"),
            "empty": ({"agents_dir": ""}, "--agents-dir"),
            "same folder": ({"agents_dir": "ai/x", "instructions_dir": "ai/x"}, "--instructions-dir"),
            "nested folders": ({"agents_dir": "ai", "instructions_dir": "ai/sub"}, "--instructions-dir"),
            "state folder": ({"skills_dir": ".agent-workflow/" + SK}, "--skills-dir"),
            "git folder": ({"skills_dir": ".git/" + SK}, "--skills-dir"),
            "handoffs folder": ({"agents_dir": "WORKFLOW_HANDOFFS/a"}, "--agents-dir"),
            "rewritten twice": ({"skills_dir": SK + "/extra"}, "--skills-dir"),
            "context inside a managed folder": ({"skills_dir": "ai/s", "context_file": "ai/s/" + CTX}, "--context-file"),
        }
        for label, (options, option) in cases.items():
            with self.subTest(label):
                with self.assertRaises(WfError) as raised:
                    engine.plan_adopt(self.src, self.target, options)
                self.assertIn("invalid custom layout", str(raised.exception))
                self.assertIn(option, str(raised.exception))
        self.assertEqual(snapshot(self.target), {})

    def test_a_file_where_a_folder_is_needed_is_reported_clearly(self):
        self.put(".claude", "i am a file\n")
        with self.assertRaises(WfError) as raised:
            engine.plan_adopt(self.src, self.target, claude_options())
        self.assertIn("is a file, not a folder", str(raised.exception))
        self.reset_target()
        (self.target / ".claude").mkdir()
        (self.target / CLAUDE.context).mkdir()  # the context location is a folder
        with self.assertRaises(WfError) as raised:
            engine.plan_adopt(self.src, self.target, claude_options())
        self.assertIn("not a regular file", str(raised.exception))
        self.assertEqual(sorted(snapshot(self.target)), [".claude", CLAUDE.context])  # nothing was written
    def test_upgrade_rollback_and_uninstall_honour_the_custom_layout(self):
        self.adopt(**claude_options())
        adopted = snapshot(self.target, BACKUPS)
        src2 = build_source(self.base / "template2", version="2.1.0", variant=1)
        plan, journal = self.upgrade(src2)
        names = self.names(plan)
        self.assertEqual(names[p(".claude", AG, "planner.agent.md")], "replace")
        self.assertEqual(names[p(".claude", SK, "extra-tool", "SKILL.md")], "add")
        self.assert_installed_matches_template(CLAUDE, src2)
        self.assertEqual(self.state()["layout"], CLAUDE.to_dict())
        engine.plan_upgrade(src2, self.target, claude_options())  # the same locations are fine ...
        for options in ({"agents_dir": "elsewhere"}, {"layout": "github"}, {"layout": "template"}):
            with self.subTest(options=options):
                with self.assertRaises(WfError) as raised:
                    engine.plan_upgrade(src2, self.target, options)  # ... moving an install is refused
                self.assertIn("not supported", str(raised.exception))
        engine.rollback(self.target, apply=True)
        self.assertEqual(snapshot(self.target, BACKUPS), adopted)
        engine.rollback(self.target, apply=True)
        self.assertFalse(self.exists(".claude"))
        self.adopt(**claude_options())
        engine.apply_plan(engine.plan_uninstall(self.target))
        for rel in (CLAUDE.agents, CLAUDE.instructions, CLAUDE.skills):
            self.assertFalse(self.exists(rel), rel)  # emptied managed folders are removed
        self.assertTrue(self.exists(CLAUDE.context))  # the project context is never removed

    def test_doctor_checks_the_custom_folders(self):
        self.adopt(**claude_options())
        with mock.patch.object(inst_doctor, "jsonschema_version", return_value="4.23.0"):
            checks = {item["id"]: item for item in engine.doctor(self.target)["checks"]}
            self.assertEqual(checks["install-state"]["status"], "ok")
            self.assertIn("custom layout", checks["install-state"]["message"])
            for check_id in ("files-present", "files-pristine", "leftover-new", "references", "context"):
                self.assertEqual(checks[check_id]["status"], "ok", check_id)
            self.put(p(".claude", AG, "planner.agent.md"), "tampered\n")
            (self.target / p(".claude", SK, "create-plan", "SKILL.md.new")).write_text("x")
            (self.target / p(".claude", SK, "prompter", "SKILL.md")).unlink()
            checks = {item["id"]: item for item in engine.doctor(self.target)["checks"]}
        self.assertIn(p(".claude", AG, "planner.agent.md"), checks["files-modified"]["details"])
        self.assertIn(p(".claude", SK, "create-plan", "SKILL.md.new"), checks["leftover-new"]["details"])
        self.assertIn(p(".claude", SK, "prompter", "SKILL.md"), checks["files-missing"]["details"])
        self.assertEqual(checks["references"]["status"], "problem")  # the other skills still point to the removed one

    def test_legacy_installs_in_custom_folders_are_found_when_the_locations_are_named(self):
        layout = Layout("ai/" + AG, "ai/" + IN, "ai/" + SK, "ai/" + CTX)
        options = {"agents_dir": layout.agents, "instructions_dir": layout.instructions, "skills_dir": layout.skills, "context_file": layout.context}
        for rendered in (True, False):
            with self.subTest(rendered=rendered):
                self.reset_target()
                self.install_legacy(layout, rendered=rendered)
                blind = engine.detect(self.target, self.src)
                self.assertFalse(blind.legacy["found"])  # not a place the probe knows
                report = engine.detect(self.target, self.src, options)
                self.assertTrue(report.legacy["found"])
                self.assertTrue(report.legacy["exact"])
                self.assertEqual((report.legacy["label"], report.layout_name, report.recommendation), ("1.5.2", "custom", "upgrade"))
                self.assertEqual((report.legacy["pristine"], report.legacy["modified"]), (10, 0))
                plan, _ = self.upgrade(**options)
                self.assertEqual(plan.layout, layout)
                self.assertEqual(self.names(plan)[installed_path(PLANNER, layout)], "replace")
                self.assertEqual(self.names(plan)[installed_path(PROMPTIZER_OLD, layout)], "remove-obsolete")
                self.assert_installed_matches_template(layout)
                self.assertEqual(self.state()["layout"], layout.to_dict())

    def test_adopt_on_a_legacy_install_in_custom_folders_replaces_pristine_files(self):
        layout = Layout("ai/" + AG, "ai/" + IN, "ai/" + SK, "ai/" + CTX)
        self.install_legacy(layout, rendered=True, modify={PLANNER: agent_text("Planner", "my planner")})
        options = {"agents_dir": layout.agents, "instructions_dir": layout.instructions, "skills_dir": layout.skills, "context_file": layout.context}
        plan, _ = self.adopt(**options)
        names = self.names(plan)
        self.assertEqual(names[installed_path(EXECUTOR, layout)], "replace")
        self.assertEqual(names[installed_path(PLANNER, layout)], "conflict-new")  # adopt never assumes a modified file is ours
        self.assertFalse(self.exists(".github"))

    def test_the_cli_takes_the_four_options(self):
        argv = ["--agents-dir", CLAUDE.agents, "--instructions-dir", CLAUDE.instructions, "--skills-dir", CLAUDE.skills, "--context-file", CLAUDE.context]
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", self.target, *argv)
        self.assertEqual((code, data["layout_name"], data["dry_run"]), (0, "custom", True))
        self.assertEqual(data["layout"], CLAUDE.to_dict())
        self.assertEqual(snapshot(self.target), {})
        code, out, _ = run_cli("adopt", "--source", self.src, "--target", self.target, *argv)
        self.assertIn("layout:   custom (agents %s" % CLAUDE.agents, out)
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", self.target, "--apply", *argv)
        self.assertEqual(code, 0)
        self.assertTrue(self.exists(p(".claude", AG, "planner.agent.md")))
        code, _, err = run_cli("adopt", "--source", self.src, "--target", self.target, "--agents-dir", "../outside")
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)
        for command in ("adopt", "upgrade", "detect"):
            help_text = run_cli(command, "-h")[1]
            for option in ("--agents-dir", "--instructions-dir", "--skills-dir", "--context-file", "--layout"):
                self.assertIn(option, help_text, "%s %s" % (command, option))


# ===========================================================================
# reports: adoption-report.md and upgrade-report.md
# ===========================================================================

ADOPT_REPORT = ".agent-workflow/adoption-report.md"
UPGRADE_REPORT = ".agent-workflow/upgrade-report.md"


class ReportTests(EngineCase):
    def test_adopt_writes_the_adoption_report(self):
        plan, journal = self.adopt()
        report = self.read(ADOPT_REPORT).decode("utf-8")
        self.assertIn("# Adoption report", report)
        self.assertIn("- Operation: adopt (agent-workflow 2.0.0)", report)
        self.assertIn(".agent-workflow/backup/%s/" % journal.id, report)
        self.assertIn("## Added (", report)
        self.assertIn("`%s`" % p(".github", AG, "planner.agent.md"), report)
        self.assertIn("`%s`" % p(".github", CTX), report)  # the draft context is listed as added
        self.assertIn("- Conflicts: 0", report)
        self.assertNotIn("## Conflicts", report)
        self.assertIn("in-flight artifacts untouched: 0 files", report)
        self.assertIn("## Discovery summary", report)
        self.assertNotIn("(state)", report)  # the engine's own files are not listed as changes
        self.assertNotIn("(report)", report)

    def test_conflicts_of_an_adoption_are_listed_with_their_sidecars(self):
        foreign = p(".github", AG, "planner.agent.md")
        self.put(foreign, "# my own planner\n")
        self.adopt()
        report = self.read(ADOPT_REPORT).decode("utf-8")
        self.assertIn("## Conflicts - resolve these (1)", report)
        self.assertIn("`%s` -> `%s.new`" % (foreign, foreign), report)
        self.assertIn("foreign file at a managed path is never overwritten", report)
        self.assertIn("conflict: %s was kept" % foreign, report)

    def test_a_later_adopt_that_changes_something_rewrites_the_report_and_rollback_restores_the_old_one(self):
        self.adopt()
        first = self.read(ADOPT_REPORT)
        plan, journal = self.adopt(with_docs=True)
        self.assertEqual(self.names(plan)[ADOPT_REPORT], "report-update")
        second = self.read(ADOPT_REPORT)
        self.assertNotEqual(second, first)
        self.assertIn(".agent-workflow/docs/README.md", second.decode("utf-8"))
        self.assertEqual((journal.path / "files" / ".agent-workflow" / "adoption-report.md").read_bytes(), first)
        engine.rollback(self.target, apply=True)
        self.assertEqual(self.read(ADOPT_REPORT), first)

    def test_nothing_changed_means_no_report_is_written(self):
        self.adopt()
        before = snapshot(self.target)
        plan, journal = self.adopt()
        self.assertEqual(self.names(plan)[ADOPT_REPORT], "noop")
        self.assertIsNone(journal.id)
        plan, journal = self.upgrade()
        self.assertNotIn(UPGRADE_REPORT, self.names(plan))
        self.assertIsNone(journal.id)
        self.assertEqual(snapshot(self.target), before)

    def test_a_dry_run_writes_no_report(self):
        self.adopt(apply=False)
        self.assertFalse(self.exists(ADOPT_REPORT))
        self.install_legacy(TEMPLATE)
        self.upgrade(apply=False)
        self.assertFalse(self.exists(UPGRADE_REPORT))

    def test_upgrade_writes_the_report_of_what_was_added_replaced_kept_removed_and_conflicting(self):
        self.install_legacy(TEMPLATE, modify={PLANNER: agent_text("Planner", "my planner"), CREATE_PROMPT: "custom instructions\n"})
        self.put("COMPLETION_SUMMARY.md", "# my own summary\n")
        self.put(p(SK, "promptizer", "extra-notes.md"), "# a file we never shipped\n")
        before = snapshot(self.target)
        plan, journal = self.upgrade()
        report = self.read(UPGRADE_REPORT).decode("utf-8")
        self.assertIn("# Upgrade report", report)
        self.assertIn("- Operation: upgrade (agent-workflow 2.0.0, from 1.5.2)", report)
        self.assertIn("Earlier install detected: 1.5.2 (8 pristine, 2 modified, 0 missing of 10 known files)", report)
        self.assertIn(".agent-workflow/backup/%s/" % journal.id, report)
        self.assertIn("- Generated: ", report)
        sections = {}
        for block in report.split("\n## ")[1:]:
            heading = block.split("\n", 1)[0]
            sections[heading.split(" (", 1)[0]] = block
        self.assertIn("`%s`" % p(SK, "prompter", "SKILL.md"), sections["Added"])
        self.assertIn("`%s`" % EXECUTOR, sections["Replaced or updated"])
        self.assertIn("`%s`" % CREATE_PROMPT, sections["Kept"])
        self.assertIn("`COMPLETION_SUMMARY.md`", sections["Kept"])  # an obsolete document is only ever reported
        self.assertIn("`%s`" % PROMPTIZER_OLD, sections["Removed"])
        self.assertIn("`%s`" % p(SK, "promptizer", "extra-notes.md"), sections["Removed"])
        self.assertIn("`%s` -> `%s.new`" % (PLANNER, PLANNER), sections["Conflicts - resolve these"])
        self.assertIn("modified locally and changed in the template since legacy 1.5.2", sections["Conflicts - resolve these"])
        self.assertIn("Resolve every conflict listed above", report)
        self.assertNotIn("Discovery summary", report)
        self.assertEqual(plan.exit_code, 1)
        engine.rollback(self.target, apply=True)  # the report was created by this upgrade: the rollback removes it
        self.assertEqual(snapshot(self.target, BACKUPS), before)
        self.assertFalse(self.exists(UPGRADE_REPORT))

    def test_every_upgrade_rewrites_the_report_and_keeps_the_previous_one_in_the_backup(self):
        self.adopt()
        src2 = build_source(self.base / "template2", version="2.1.0", variant=1)
        plan, first_journal = self.upgrade(src2)
        first = self.read(UPGRADE_REPORT)
        self.assertIn("(agent-workflow 2.1.0, from 2.0.0)", first.decode("utf-8"))
        self.assertIn("`%s`" % installed_path(p(SK, "extra-tool", "SKILL.md"), GITHUB), first.decode("utf-8"))
        src3 = build_source(self.base / "template3", version="2.2.0", variant=1, extra={p(SK, "more", "SKILL.md"): skill_text("More")})
        plan, second_journal = self.upgrade(src3)
        self.assertEqual(self.names(plan)[UPGRADE_REPORT], "report-update")
        self.assertIn("(agent-workflow 2.2.0, from 2.1.0)", self.read(UPGRADE_REPORT).decode("utf-8"))
        self.assertEqual((second_journal.path / "files" / ".agent-workflow" / "upgrade-report.md").read_bytes(), first)
        engine.rollback(self.target, apply=True)
        self.assertEqual(self.read(UPGRADE_REPORT), first)

    def test_the_cli_names_the_report(self):
        self.install_legacy(TEMPLATE)
        code, out, _ = run_cli("upgrade", "--source", self.src, "--target", self.target, "--apply")
        self.assertEqual(code, 0)
        self.assertIn("report: .agent-workflow/upgrade-report.md", out)
        self.assertTrue(self.exists(UPGRADE_REPORT))
        fresh = self.base / "fresh"
        fresh.mkdir()
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", fresh, "--apply")
        self.assertEqual(code, 0)
        self.assertTrue(data["backup_id"])
        self.assertTrue((fresh / ".agent-workflow" / "adoption-report.md").is_file())


class CustomDetectorsEngineTests(EngineCase):
    DETECTORS = ".agent-workflow/detectors.json"
    REPORT_PACK = {
        "id": "report-pack", "markers": ["*.docx", "templates/*.dotx"], "protected_paths": ["build/"],
        "checks": [{"id": "lint-docs", "command": "<validate-command>", "confidence": "low", "note": "validates the templates"}],
    }

    def test_project_defined_detectors_reach_the_context_the_discovery_and_the_report(self):
        write_files(self.target, {
            self.DETECTORS: json.dumps({"version": 1, "detectors": [self.REPORT_PACK]}), "annual.docx": b"PK\x03\x04", "build/out.pdf": b"%PDF",
        }, "\n")
        before = snapshot(self.target, BACKUPS)
        plan, _ = self.adopt()
        self.assertEqual(plan.warnings, [])
        discovery = json.loads(self.read(".agent-workflow/discovery.json").decode("utf-8"))
        self.assertEqual([stack["id"] for stack in discovery["stacks"]], ["report-pack"])
        self.assertEqual(discovery["custom_detectors"]["loaded"], ["report-pack"])
        context = self.read(p(".github", CTX)).decode("utf-8")
        self.assertIn("Stack: report-pack [custom detector] (evidence: `annual.docx`)", context)
        self.assertIn("`<validate-command>` (report-pack, confidence low - validates the templates) <confirm>", context)
        self.assertIn("`build/` (auto-detected, confirm)", context)
        self.assertNotIn("no automated checks detected", context)
        self.assertIn("Stacks: report-pack", self.read(ADOPT_REPORT).decode("utf-8"))
        engine.rollback(self.target, apply=True)  # the detectors file belongs to the project: it is never touched
        self.assertEqual(snapshot(self.target, BACKUPS), before)

    def test_a_malformed_detectors_file_is_only_a_warning(self):
        write_files(self.target, {self.DETECTORS: "{broken", "package.json": "{}"}, "\n")
        plan, journal = self.adopt()
        self.assertEqual((plan.exit_code, journal.status), (0, "complete"))
        self.assertTrue(any("not valid JSON" in item for item in plan.warnings))
        report = self.read(ADOPT_REPORT).decode("utf-8")
        self.assertIn("## Needs attention", report)
        self.assertIn("not valid JSON", report)
        self.assertIn("Stacks: node", report)  # the built-in detection still works
        fresh = self.base / "fresh"
        fresh.mkdir()
        write_files(fresh, {self.DETECTORS: json.dumps({"version": 1, "detectors": ["oops", self.REPORT_PACK]})}, "\n")
        code, out, _ = run_cli("adopt", "--source", self.src, "--target", fresh)
        self.assertEqual(code, 0)
        self.assertIn("WARNING: .agent-workflow/detectors.json: detectors[0] is not an object", out)
        code, data, _ = cli_json("detect", "--source", self.src, "--target", fresh)
        self.assertTrue(any("detectors[0] is not an object" in item for item in data["notes"]))
        self.assertEqual(data["recommendation"], "adopt")


# ===========================================================================
# 13: adopt-task evidence pack (with and without git)
# ===========================================================================

def evidence_of(target, slug):
    folder = Path(target) / "WORKFLOW_HANDOFFS" / slug / "context"
    return json.loads((folder / "as-is.json").read_text(encoding="utf-8")), (folder / "as-is.md").read_text(encoding="utf-8")


class AdoptTaskTests(EngineCase):
    EPOCH = 1700000000  # 2023-11-14T22:13:20Z

    def snapshot_project(self):
        write_files(self.target, {
            "docs/old.md": "old", "docs/new.md": "new notes", "data/table.csv": "a,b\n1,2\n", "notes.txt": "n",
            "node_modules/dep/x.js": "x", ".agent-workflow/state.json": "{}", "WORKFLOW_HANDOFFS/t/plan.json": "{}",
        }, "\n")
        for position, rel in enumerate(("docs/old.md", "data/table.csv", "notes.txt", "docs/new.md")):
            stamp = self.EPOCH + position * 100
            os.utime(str(self.target / rel), (stamp, stamp))

    def test_without_git_a_filesystem_snapshot_replaces_the_history(self):
        self.snapshot_project()
        before = snapshot(self.target)
        result = engine.adopt_task(self.target, "legacy-docs", note="what we know")
        self.assertFalse(result["git"])
        self.assertEqual(result["history"], "no git history available")
        evidence, summary = evidence_of(self.target, "legacy-docs")
        self.assertEqual(evidence["history"], {"git": False, "message": "no git history available"})
        self.assertFalse(evidence["git"]["is_repo"])
        self.assertEqual(evidence["git"]["note"], "no git history available")
        snap = evidence["snapshot"]
        self.assertEqual(snap["source"], "filesystem")
        self.assertIn("no git history available", snap["note"])
        self.assertEqual([item["path"] for item in snap["files"]], ["docs/new.md", "notes.txt", "data/table.csv", "docs/old.md"])  # newest first
        self.assertEqual((snap["files"][0]["bytes"], snap["files"][0]["modified"]), (len("new notes"), "2023-11-14T22:18:20Z"))
        self.assertEqual((snap["scanned"], snap["truncated"]), (4, False))  # vendored and method folders are not part of it
        key = evidence["key_files"]
        self.assertEqual(key["source"], "most recently modified files")
        self.assertEqual([item["path"] for item in key["files"]], [item["path"] for item in snap["files"]])
        for item in key["files"]:
            content = (self.target / item["path"]).read_bytes()
            self.assertEqual(item["sha256"], hashlib.sha256(content).hexdigest())
            self.assertEqual(item["bytes"], len(content))
            self.assertRegex(item["modified"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertIn("no git history available", summary)
        self.assertIn("## Most recently modified files (newest first)", summary)
        self.assertIn("- `docs/new.md` (9 bytes, 2023-11-14T22:18:20Z)", summary)
        self.assertEqual(evidence["note"], "what we know")
        now = snapshot(self.target)
        self.assertEqual(
            set(now) - set(before),
            {"WORKFLOW_HANDOFFS/legacy-docs", "WORKFLOW_HANDOFFS/legacy-docs/context", "WORKFLOW_HANDOFFS/legacy-docs/context/as-is.json",
             "WORKFLOW_HANDOFFS/legacy-docs/context/as-is.md"})
        for rel, content in before.items():
            self.assertEqual(now[rel], content, rel)  # the project itself is read-only
        with self.assertRaises(WfError) as raised:
            engine.adopt_task(self.target, "legacy-docs")
        self.assertIn("refusing to overwrite", str(raised.exception))

    def test_the_snapshot_and_the_key_files_are_capped(self):
        self.snapshot_project()
        with mock.patch.object(inst_task, "MAX_SNAPSHOT_FILES", 2), mock.patch.object(inst_task, "MAX_KEY_FILES", 1):
            engine.adopt_task(self.target, "capped")
        evidence, summary = evidence_of(self.target, "capped")
        self.assertEqual([item["path"] for item in evidence["snapshot"]["files"]], ["docs/new.md", "notes.txt"])
        self.assertEqual((evidence["snapshot"]["scanned"], evidence["snapshot"]["limit"]), (4, 2))
        self.assertEqual(len(evidence["key_files"]["files"]), 1)
        self.assertTrue(evidence["key_files"]["truncated"])
        self.assertIn("Only the newest 2 of 4 files are listed", summary)
        with mock.patch.object(inst_task, "MAX_SNAPSHOT_SCAN", 3):
            engine.adopt_task(self.target, "scan-cap")
        evidence, summary = evidence_of(self.target, "scan-cap")
        self.assertTrue(evidence["snapshot"]["truncated"])
        self.assertEqual(evidence["snapshot"]["scanned"], 3)
        self.assertIn("The scan stopped after 3 files", summary)

    def test_files_installed_by_the_method_are_not_part_of_the_tasks_evidence(self):
        self.snapshot_project()
        self.adopt()
        managed = set(self.state()["files"])
        engine.adopt_task(self.target, "after-adoption")
        evidence, _ = evidence_of(self.target, "after-adoption")
        listed = [item["path"] for item in evidence["snapshot"]["files"]]
        self.assertEqual(managed & set(listed), set())
        self.assertIn(p(".github", CTX), listed)  # the draft context belongs to the project
        self.assertIn("docs/new.md", listed)
        self.assertEqual(managed & {item["path"] for item in evidence["key_files"]["files"]}, set())
        engine.adopt_task(self.target, "explicit-managed", paths=[p(".github", AG)])  # naming them is still possible
        evidence, _ = evidence_of(self.target, "explicit-managed")
        named = {item["path"] for item in evidence["key_files"]["files"]}
        self.assertTrue(named)
        self.assertTrue(named <= managed)

    @unittest.skipUnless(GIT, "git not available")
    def test_with_git_the_installed_method_files_are_not_key_files_either(self):
        git_in(self.target, "init", "-q")
        for key, value in (("user.email", "t@example.com"), ("user.name", "T"), ("commit.gpgsign", "false")):
            git_in(self.target, "config", key, value)
        write_files(self.target, {"README.md": "# r\n"}, "\n")
        git_in(self.target, "add", "-A")
        git_in(self.target, "commit", "-q", "-m", "first")
        self.adopt()  # git reports the new folders as a whole
        write_files(self.target, {"src/new.py": "x = 1\n"}, "\n")
        managed = set(self.state()["files"])
        engine.adopt_task(self.target, "after-adoption")
        evidence, _ = evidence_of(self.target, "after-adoption")
        keys = {item["path"] for item in evidence["key_files"]["files"]}
        self.assertEqual(managed & keys, set())
        self.assertTrue(all(not item.startswith(".agent-workflow/") for item in keys))
        self.assertIn("src/new.py", keys)
        self.assertIn(p(".github", CTX), keys)

    def test_explicit_paths_big_files_and_an_ignored_base(self):
        self.snapshot_project()
        with mock.patch.object(inst_task, "MAX_HASH_BYTES", 5):
            engine.adopt_task(self.target, "explicit", base="main", paths=["docs"])
        evidence, summary = evidence_of(self.target, "explicit")
        self.assertEqual(evidence["key_files"]["source"], "paths")
        files = {item["path"]: item for item in evidence["key_files"]["files"]}
        self.assertEqual(sorted(files), ["docs/new.md", "docs/old.md"])
        self.assertIsNone(files["docs/new.md"]["sha256"])  # 9 bytes: over the (patched) hashing limit
        self.assertIn("not hashed", files["docs/new.md"]["skipped"])
        self.assertEqual(files["docs/old.md"]["sha256"], sha256_bytes(b"old"))
        self.assertIn("--base main was ignored: no git history available", evidence["warnings"])
        self.assertIn("Warning: --base main was ignored", summary)
        for bad in ("../outside", "missing/file.txt", "C:/x"):
            with self.subTest(bad=bad):
                with self.assertRaises(WfError):
                    engine.adopt_task(self.target, "bad-paths", paths=[bad])
        self.assertFalse(self.exists("WORKFLOW_HANDOFFS/bad-paths"))

    def test_a_folder_of_documents_gets_the_neutral_facts(self):
        write_files(self.target, {"Reports/q1.docx": b"PK\x03\x04", "Budget/plan.xlsx": b"PK\x03\x04", "README.md": "# Notes\n", ".gitlab-ci.yml": "x: 1\n"}, "\n")
        engine.adopt_task(self.target, "office")
        evidence, summary = evidence_of(self.target, "office")
        self.assertEqual(evidence["census"]["documents"]["files"], 2)
        self.assertEqual(evidence["census"]["spreadsheets_data"]["files"], 1)
        self.assertEqual(evidence["ci"], [".gitlab-ci.yml"])
        self.assertEqual(evidence["checks"], [])
        self.assertIn("Checks: no automated checks detected: define them, or use observation criteria with a precise checklist.", summary)
        self.assertEqual({item["path"] for item in evidence["snapshot"]["files"]}, {"Reports/q1.docx", "Budget/plan.xlsx", "README.md", ".gitlab-ci.yml"})

    @unittest.skipUnless(CAN_SYMLINK, "symbolic links are not available here")
    def test_linked_files_are_not_part_of_the_snapshot(self):
        self.snapshot_project()
        outside = self.base / "outside.md"
        outside.write_text("outside\n")
        os.symlink(str(outside), str(self.target / "link.md"))
        engine.adopt_task(self.target, "linked")
        evidence, _ = evidence_of(self.target, "linked")
        self.assertNotIn("link.md", [item["path"] for item in evidence["snapshot"]["files"]])

    @unittest.skipUnless(GIT, "git not available")
    def test_with_git_the_pack_records_branch_commits_and_changed_files(self):
        git_in(self.target, "init", "-q")
        for key, value in (("user.email", "t@example.com"), ("user.name", "T"), ("commit.gpgsign", "false")):
            git_in(self.target, "config", key, value)
        git_in(self.target, "checkout", "-q", "-b", "feature/x")
        write_files(self.target, {"src/app.py": "print(1)\n", "README.md": "# r\n"}, "\n")
        git_in(self.target, "add", "-A")
        git_in(self.target, "commit", "-q", "-m", "first")
        first = git_in(self.target, "rev-parse", "HEAD").strip()
        write_files(self.target, {"src/app.py": "print(2)\n"}, "\n")
        git_in(self.target, "add", "-A")
        git_in(self.target, "commit", "-q", "-m", "second change")
        write_files(self.target, {"src/new.py": "x = 1\n", "README.md": "# changed\n"}, "\n")
        before = snapshot(self.target, (".git",))
        result = engine.adopt_task(self.target, "feature", base=first, note="n")
        self.assertTrue(result["git"])
        self.assertEqual((result["commits"], result["changed_files"]), (1, 2))
        evidence, summary = evidence_of(self.target, "feature")
        self.assertEqual(evidence["history"], {"git": True, "message": "git history available"})
        self.assertIsNone(evidence["snapshot"])
        git = evidence["git"]
        self.assertEqual((git["branch"], git["base_commit"]), ("feature/x", first))
        self.assertEqual([item["subject"] for item in git["commits_since_base"]], ["second change"])
        self.assertEqual(sorted(git["dirty_files"]), ["README.md", "src/new.py"])
        self.assertEqual({row["path"] for row in git["diffstat"]}, {"README.md", "src/app.py"})
        self.assertEqual(evidence["key_files"]["source"], "changed files")
        digests = {item["path"]: item["sha256"] for item in evidence["key_files"]["files"]}
        self.assertEqual(digests["src/new.py"], sha256_bytes(b"x = 1\n"))
        self.assertIn("Branch `feature/x`", summary)
        self.assertIn("second change", summary)
        now = snapshot(self.target, (".git",))
        for rel, content in before.items():
            self.assertEqual(now[rel], content, rel)
        for bad in ("--evil", "no-such-ref"):
            with self.subTest(base=bad):
                with self.assertRaises(WfError):
                    engine.adopt_task(self.target, "bad-base", base=bad)
        self.assertFalse(self.exists("WORKFLOW_HANDOFFS/bad-base"))

    @unittest.skipUnless(GIT, "git not available")
    def test_a_clean_repository_falls_back_to_the_project_manifests(self):
        git_in(self.target, "init", "-q")
        for key, value in (("user.email", "t@example.com"), ("user.name", "T"), ("commit.gpgsign", "false")):
            git_in(self.target, "config", key, value)
        write_files(self.target, {"README.md": "# r\n", "Makefile": "test:\n\techo\n", "src/app.py": "x\n"}, "\n")
        git_in(self.target, "add", "-A")
        git_in(self.target, "commit", "-q", "-m", "first")
        engine.adopt_task(self.target, "clean")
        evidence, _ = evidence_of(self.target, "clean")
        self.assertEqual(evidence["key_files"]["source"], "project manifests")
        self.assertEqual({item["path"] for item in evidence["key_files"]["files"]}, {"README.md", "Makefile"})

    def test_the_cli_reports_the_missing_history(self):
        self.snapshot_project()
        code, data, _ = cli_json("adopt-task", "slug-one", "--target", self.target)
        self.assertEqual(code, 0)
        self.assertTrue(data["ok"])
        self.assertFalse(data["git"])
        self.assertEqual(data["history"], "no git history available")
        self.assertEqual(data["files"], ["WORKFLOW_HANDOFFS/slug-one/context/as-is.json", "WORKFLOW_HANDOFFS/slug-one/context/as-is.md"])
        self.assertEqual(data["snapshot_files"], 4)
        code, out, _ = run_cli("adopt-task", "slug-two", "--target", self.target, "--note", "n")
        self.assertEqual(code, 0)
        self.assertIn("no git history available: recorded a snapshot of the 4 most recently modified files instead", out)
        code, _, err = run_cli("adopt-task", "../evil", "--target", self.target)
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)


# ===========================================================================
# 12: read-only scan of the in-flight artifacts
# ===========================================================================

class ScanArtifactsTests(EngineCase):
    def put_example(self, rel="WORKFLOW_HANDOFFS/example/brief.json"):
        path = self.target / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((SKILL_DIR / "handoff.example.json").read_bytes())
        return rel

    def put_broken(self):
        write_files(self.target, {
            "WORKFLOW_HANDOFFS/broken/plan.json": json.dumps({"schema_version": "1.0", "stage": "plan", "task_id": "broken"}),
            "WORKFLOW_HANDOFFS/broken/raw.json": '{"schema_version": "1.0", "stage": "plan", ',
            "WORKFLOW_HANDOFFS/broken/other.json": json.dumps({"unrelated": True}),
            "WORKFLOW_HANDOFFS/broken/notes.txt": "not json",
        }, "\n")

    @unittest.skipUnless(have_jsonschema(), "jsonschema not available")
    def test_a_legacy_example_is_valid_a_malformed_envelope_is_invalid_and_nothing_is_modified(self):
        good = self.put_example()
        self.put_broken()
        before = snapshot(self.target / "WORKFLOW_HANDOFFS")
        items = {item.path: item for item in engine.scan_artifacts(self.target)}
        self.assertEqual(sorted(items), sorted([good, "WORKFLOW_HANDOFFS/broken/plan.json", "WORKFLOW_HANDOFFS/broken/raw.json"]))
        self.assertIs(items[good].valid, True)
        self.assertEqual((items[good].schema_version, items[good].stage, items[good].errors), ("1.0", "brief", []))
        bad = items["WORKFLOW_HANDOFFS/broken/plan.json"]
        self.assertIs(bad.valid, False)
        self.assertTrue(bad.errors)
        raw = items["WORKFLOW_HANDOFFS/broken/raw.json"]
        self.assertIs(raw.valid, False)
        self.assertIn("not valid JSON", raw.errors[0])
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), before)
        summary = engine.artifacts_summary(list(items.values()))
        self.assertEqual((summary["total"], summary["valid"], summary["invalid"], summary["unchecked"]), (3, 1, 2, 0))
        self.assertEqual(summary["message"], "in-flight artifacts untouched: 3 files (1 valid, 2 legacy/invalid)")
        self.assertEqual([item["path"] for item in summary["items"]], sorted(items))

    @unittest.skipUnless(have_jsonschema(), "jsonschema not available")
    def test_plans_state_how_many_artifacts_stay_untouched_and_invalid_ones_are_findings(self):
        self.put_example()
        write_files(self.target, {"WORKFLOW_HANDOFFS/broken/plan.json": json.dumps({"schema_version": "1.0", "stage": "plan"})}, "\n")
        handoffs = snapshot(self.target / "WORKFLOW_HANDOFFS")
        plan, _ = self.adopt()
        self.assertEqual(plan.exit_code, 1)
        self.assertTrue(any("do not validate" in item for item in plan.findings))
        code, out, _ = run_cli("upgrade", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 1)
        self.assertIn("in-flight artifacts untouched: 2 files (1 valid, 1 legacy/invalid)", out)
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoffs)

    def test_without_jsonschema_the_verdict_is_unchecked_and_not_a_finding(self):
        self.put_example()

        class Blocked(Exception):
            pass

        def refuse(*args, **kwargs):
            raise Blocked("jsonschema >=4.23.0 is required for handoff validation.")

        stub = types.SimpleNamespace(Blocked=Blocked, validate_path=refuse)
        with mock.patch.object(inst_scan, "_load_validator", return_value=stub):
            items = engine.scan_artifacts(self.target)
            plan = engine.plan_adopt(self.src, self.target, {})
        self.assertEqual([item.valid for item in items], [None])
        self.assertIn("jsonschema", items[0].warnings[0])
        self.assertEqual(engine.artifacts_summary(items)["message"], "in-flight artifacts untouched: 1 files (0 valid, 0 legacy/invalid, 1 unchecked)")
        self.assertEqual(plan.exit_code, 0)

    def test_a_validator_that_cannot_be_loaded_is_reported_per_file(self):
        self.put_example()
        with mock.patch.object(inst_scan, "_load_validator", side_effect=ImportError("no validator")):
            items = engine.scan_artifacts(self.target)
        self.assertEqual([item.valid for item in items], [None])
        self.assertIn("validator unavailable", items[0].warnings[0])

    def test_folders_without_artifacts_and_unreadable_files_are_fine(self):
        self.assertEqual(engine.scan_artifacts(self.target), [])
        write_files(self.target, {"WORKFLOW_HANDOFFS/t/binary.json": b"\xff\xfe\x00\x01", "WORKFLOW_HANDOFFS/t/empty.json": ""}, "\n")
        self.assertEqual(engine.scan_artifacts(self.target), [])

    @unittest.skipUnless(CAN_SYMLINK, "symbolic links are not available here")
    def test_linked_files_are_ignored(self):
        outside = self.base / "outside.json"
        outside.write_bytes((SKILL_DIR / "handoff.example.json").read_bytes())
        (self.target / "WORKFLOW_HANDOFFS" / "t").mkdir(parents=True)
        os.symlink(str(outside), str(self.target / "WORKFLOW_HANDOFFS" / "t" / "link.json"))
        self.assertEqual(engine.scan_artifacts(self.target), [])


# ===========================================================================
# 16: doctor
# ===========================================================================

class DoctorTests(EngineCase):
    def setUp(self):
        super().setUp()
        patcher = mock.patch.object(inst_doctor, "jsonschema_version", return_value="4.23.0")
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_doctor(self, **kwargs):
        report = engine.doctor(self.target, **kwargs)
        return report, {item["id"]: item for item in report["checks"]}

    def test_a_clean_install_has_no_problems(self):
        self.adopt()
        report, checks = self.run_doctor()
        self.assertEqual((report["problems"], report["exit_code"], report["ok"]), (0, 0, True))
        for check_id in ("install-state", "files-present", "files-pristine", "leftover-new", "references", "context", "git", "modules"):
            self.assertEqual(checks[check_id]["status"], "ok", checks[check_id])
        code, out, _ = run_cli("doctor", "--target", self.target)
        self.assertEqual(code, 0)
        self.assertIn("doctor: 0 problem(s)", out)

    def test_a_tampered_file_and_a_leftover_new_file_are_found(self):
        self.adopt()
        planner = installed_path(PLANNER, GITHUB)
        self.put(planner, "tampered\n")
        (self.target / (installed_path(p(SK, "prompter", "SKILL.md"), GITHUB) + ".new")).write_text("x")
        report, checks = self.run_doctor()
        self.assertEqual(checks["files-modified"]["status"], "warn")
        self.assertEqual(checks["files-modified"]["details"], [planner])
        self.assertEqual(checks["leftover-new"]["status"], "problem")
        self.assertEqual(checks["leftover-new"]["details"], [installed_path(p(SK, "prompter", "SKILL.md"), GITHUB) + ".new"])
        self.assertEqual((report["problems"], report["exit_code"], report["ok"]), (1, 1, False))
        code, out, _ = run_cli("doctor", "--target", self.target)
        self.assertEqual(code, 1)
        self.assertIn("[PROBLEM] leftover-new", out)
        self.assertIn("[WARN   ] files-modified", out)

    def test_missing_files_dangling_references_and_a_missing_base_archive(self):
        self.adopt()
        (self.target / installed_path(p(SK, "prompter", "SKILL.md"), GITHUB)).unlink()
        (self.target / ".agent-workflow" / "base.zip").unlink()
        report, checks = self.run_doctor()
        self.assertEqual(checks["files-missing"]["status"], "problem")
        self.assertEqual(checks["references"]["status"], "problem")
        self.assertEqual(checks["base-archive"]["status"], "warn")
        self.assertEqual(report["exit_code"], 1)

    def test_a_project_without_the_method_and_a_broken_state_file(self):
        report, checks = self.run_doctor()
        self.assertEqual(checks["install-state"]["status"], "problem")
        self.assertIn("not installed", checks["install-state"]["message"])
        self.assertEqual(report["exit_code"], 1)
        (self.target / ".agent-workflow").mkdir()
        (self.target / ".agent-workflow" / "install.json").write_text("{not json", encoding="utf-8")
        report, checks = self.run_doctor()
        self.assertEqual(checks["install-state"]["status"], "problem")
        self.assertIn("unusable", checks["install-state"]["message"])

    def test_the_hooks_file_is_checked_only_when_it_matters(self):
        def writer(skills_dir):
            return json.dumps({"version": 1, "skills_dir": skills_dir}) + "\n"

        with mock.patch.object(inst_plan, "load_hooks_writer", return_value=(writer, "")):
            self.adopt(with_hooks=True)
        report, checks = self.run_doctor()
        self.assertEqual(checks["hooks"]["status"], "ok")
        (self.target / ".github" / "hooks" / "agent-workflow.json").write_text("{broken", encoding="utf-8")
        self.assertEqual(self.run_doctor()[1]["hooks"]["status"], "problem")
        (self.target / ".github" / "hooks" / "agent-workflow.json").unlink()
        self.assertEqual(self.run_doctor()[1]["hooks"]["status"], "problem")  # enabled but missing
        self.reset_target()
        self.adopt()
        self.assertNotIn("hooks", self.run_doctor()[1])

    @unittest.skipUnless(GIT, "git not available")
    def test_the_git_attributes_hint(self):
        self.adopt()
        git_in(self.target, "init", "-q")
        self.assertEqual(self.run_doctor()[1]["git"]["status"], "warn")
        self.assertIn("text eol=lf", self.run_doctor()[1]["git"]["message"])
        (self.target / ".gitattributes").write_text("WORKFLOW_HANDOFFS/** text eol=lf\n")
        self.assertEqual(self.run_doctor()[1]["git"]["status"], "ok")

    def test_selftest_runs_the_installed_copy(self):
        self.adopt()
        report, checks = self.run_doctor(selftest=True)
        self.assertEqual(checks["selftest"]["status"], "ok")
        with mock.patch.dict(os.environ, {"FAKE_SELFTEST_RC": "3"}):
            report, checks = self.run_doctor(selftest=True)
        self.assertEqual(checks["selftest"]["status"], "problem")
        self.assertIn("exit 3", checks["selftest"]["message"])
        self.assertEqual(report["exit_code"], 1)

    def test_custom_detectors_are_checked_when_present(self):
        self.adopt()
        self.assertNotIn("detectors", self.run_doctor()[1])
        write_files(self.target, {".agent-workflow/detectors.json": json.dumps({"version": 1, "detectors": [{"id": "kit", "markers": ["*.docx"]}]})}, "\n")
        checks = self.run_doctor()[1]
        self.assertEqual(checks["detectors"]["status"], "ok")
        self.assertIn("1 custom detector", checks["detectors"]["message"])
        write_files(self.target, {".agent-workflow/detectors.json": "{broken"}, "\n")
        checks = self.run_doctor()[1]
        self.assertEqual(checks["detectors"]["status"], "warn")
        self.assertIn("not valid JSON", checks["detectors"]["details"][0])
        self.assertEqual(self.run_doctor()[0]["problems"], 0)  # a bad detectors file is a warning, never a failure

    def test_python_and_jsonschema_requirements(self):
        for version, status in (((3, 8, 10), "problem"), ((3, 10, 0), "warn"), ((3, 12, 1), "ok")):
            with self.subTest(version=version):
                report = inst_doctor._Report()
                with mock.patch.object(inst_doctor, "sys", types.SimpleNamespace(version_info=version, path=sys.path, executable=sys.executable)):
                    inst_doctor._check_python(report)
                self.assertEqual(report.checks[0]["status"], status)
        for version, status in ((None, "problem"), ("4.0.0", "problem"), ("4.23.0", "ok"), ("5.1.2", "ok")):
            with self.subTest(jsonschema=version):
                report = inst_doctor._Report()
                with mock.patch.object(inst_doctor, "jsonschema_version", return_value=version):
                    inst_doctor._check_jsonschema(report)
                self.assertEqual(report.checks[0]["status"], status)

    def test_the_json_shape(self):
        self.adopt()
        code, data, _ = cli_json("doctor", "--target", self.target)
        self.assertEqual(code, 0)
        self.assertEqual(set(data), {"ok", "problems", "warnings", "checks", "exit_code"})
        for item in data["checks"]:
            self.assertIn(item["status"], ("ok", "warn", "problem"))
            self.assertTrue(item["id"] and item["message"])


# ===========================================================================
# 15: exit codes and --json shapes
# ===========================================================================

PLAN_KEYS = {
    "ok", "operation", "dry_run", "target", "source", "layout", "layout_name", "harness", "options", "state", "legacy", "actions",
    "summary", "artifacts", "probes", "findings", "warnings", "notes", "has_changes", "exit_code",
}


class CliShapeTests(EngineCase):
    def test_adopt_dry_run_and_apply_shapes(self):
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 0)
        self.assertLessEqual(PLAN_KEYS, set(data))
        self.assertEqual((data["ok"], data["dry_run"], data["has_changes"], data["exit_code"], data["operation"]), (True, True, True, 0, "adopt"))
        self.assertEqual(data["source"]["version"], "2.0.0")
        self.assertNotIn("applied", data)
        for action in data["actions"]:
            self.assertLessEqual({"path", "kind", "action", "reason"}, set(action))
        self.assertEqual(sum(data["summary"].values()), len(data["actions"]))
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", self.target, "--apply")
        self.assertEqual(code, 0)
        self.assertFalse(data["dry_run"])
        self.assertEqual(data["applied"]["status"], "complete")
        self.assertEqual(data["applied"]["backup_id"], data["backup_id"])
        self.assertGreater(data["applied"]["entries"], 10)
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", self.target)
        self.assertEqual((code, data["has_changes"], set(data["summary"])), (0, False, {"noop"}))

    def test_conflicts_exit_with_one_and_say_why(self):
        self.put(p(".github", AG, "planner.agent.md"), "# mine\n")
        code, data, _ = cli_json("adopt", "--source", self.src, "--target", self.target)
        self.assertEqual((code, data["exit_code"]), (1, 1))
        self.assertTrue(any("conflict" in item for item in data["findings"]))
        code, out, _ = run_cli("adopt", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 1)
        self.assertIn("FINDING: conflict", out)
        self.assertIn("DRY-RUN", out)

    def test_blocked_conditions_exit_with_two_and_a_json_reason(self):
        code, out, err = run_cli("adopt", "--source", self.src, "--target", self.src, "--json")
        self.assertEqual(code, 2)
        data = json.loads(out)
        self.assertEqual((data["ok"], data["blocked"], data["exit_code"]), (False, True, 2))
        self.assertIn("template itself", data["error"])
        self.assertIn("BLOCKED", err)
        for argv in (["upgrade", "--source", self.src], ["uninstall"], ["rollback"]):
            with self.subTest(argv=argv):
                code, out, err = run_cli(*argv, "--target", self.target, "--json")
                self.assertEqual(code, 2)
                self.assertFalse(json.loads(out)["ok"])
        self.assertEqual(run_cli()[0], 2)  # no command: usage

    def test_detect_shape(self):
        code, data, _ = cli_json("detect", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 0)
        self.assertLessEqual({
            "ok", "target", "source_version", "layout", "layout_name", "installed", "method_version", "legacy", "files", "artifacts",
            "discovery", "recommendation", "notes"}, set(data))
        self.assertEqual((data["installed"], data["recommendation"]), (False, "adopt"))
        self.assertIn("census", data["discovery"])
        self.adopt()
        code, data, _ = cli_json("detect", "--source", self.src, "--target", self.target)
        self.assertEqual((data["installed"], data["method_version"], data["recommendation"]), (True, "2.0.0", "up-to-date"))
        self.assertEqual(data["files"]["pristine"], data["files"]["managed"])
        code, out, _ = run_cli("detect", "--source", self.src, "--target", self.target)
        self.assertIn("recommendation: up-to-date", out)

    def test_detect_warns_about_a_bad_detectors_file_without_changing_the_recommendation(self):
        write_files(self.target, {".agent-workflow/detectors.json": "{broken"}, "\n")
        code, data, _ = cli_json("detect", "--source", self.src, "--target", self.target)
        self.assertEqual((code, data["recommendation"]), (0, "adopt"))
        self.assertTrue(any("not valid JSON" in item for item in data["notes"]))

    def test_rollback_and_uninstall_shapes(self):
        self.adopt()
        code, data, _ = cli_json("rollback", "--target", self.target)
        self.assertEqual(code, 0)
        self.assertEqual(set(data), {"backup_id", "operation", "changes", "refused", "applied", "forced", "ok", "exit_code", "dry_run"})
        self.assertEqual((data["operation"], data["applied"], data["dry_run"], data["refused"]), ("adopt", False, True, []))
        self.put(installed_path(PLANNER, GITHUB), "edited\n")
        code, data, _ = cli_json("rollback", "--target", self.target, "--apply")
        self.assertEqual((code, data["ok"], data["applied"]), (2, False, False))
        self.assertEqual([item["path"] for item in data["refused"]], [installed_path(PLANNER, GITHUB)])
        code, data, _ = cli_json("rollback", "--target", self.target, "--apply", "--force")
        self.assertEqual((code, data["applied"], data["forced"]), (0, True, True))
        self.adopt()
        code, data, _ = cli_json("uninstall", "--target", self.target)
        self.assertEqual((code, data["operation"], data["dry_run"], data["ok"]), (0, "uninstall", True, True))
        self.assertIn("remove", data["summary"])
        code, data, _ = cli_json("uninstall", "--target", self.target, "--apply")
        self.assertEqual((code, data["applied"]["status"]), (0, "complete"))

    def test_upgrade_shape_and_the_state_free_legacy_path(self):
        self.install_legacy(TEMPLATE)
        code, data, _ = cli_json("upgrade", "--source", self.src, "--target", self.target)
        self.assertEqual(code, 0)
        self.assertEqual(data["operation"], "upgrade")
        self.assertEqual((data["legacy"]["label"], data["legacy"]["exact"], data["state"]["present"]), ("1.5.2", True, False))
        self.assertEqual(data["from_version"], "1.5.2")
        code, out, _ = run_cli("upgrade", "--source", self.src, "--target", self.target)
        self.assertIn("earlier install without state file: 1.5.2", out)

    def test_manifest_write_check_and_stale_detection(self):
        manifest = self.src / "MANIFEST.json"
        manifest.unlink()
        code, out, _ = run_cli("manifest", "--check", "--source", self.src)
        self.assertEqual(code, 1)
        self.assertIn("not current", out)
        code, data, _ = cli_json("manifest", "--check", "--source", self.src)
        self.assertEqual((code, data["ok"], data["exit_code"]), (1, False, 1))
        code, data, _ = cli_json("manifest", "--write", "--source", self.src)
        self.assertEqual((code, data["ok"], data["files"]), (0, True, len(build_manifest(self.src)["files"])))
        raw = manifest.read_bytes()
        self.assertNotIn(b"\r", raw)
        self.assertTrue(raw.endswith(b"\n"))
        code, data, _ = cli_json("manifest", "--check", "--source", self.src)
        self.assertEqual((code, data["ok"], data["problems"]), (0, True, []))
        (self.src / SK / "approval-gate" / "SKILL.md").write_bytes(b"changed\n")
        code, data, _ = cli_json("manifest", "--check", "--source", self.src)
        self.assertEqual(code, 1)
        self.assertTrue(data["problems"][0].startswith("stale: "))
        code, out, _ = run_cli("manifest", "--source", self.src)
        self.assertEqual(json.loads(out)["method_version"], "2.0.0")  # without options the manifest is printed
        self.assertEqual(run_cli("manifest", "--write", "--check", "--source", self.src)[0], 2)
        self.assertEqual(run_cli("manifest", "--source", self.base / "nope")[0], 2)


# ===========================================================================
# manifest
# ===========================================================================

class ManifestTests(EngineCase):
    def test_roles_install_flags_and_hashes(self):
        entries = {entry["path"]: entry for entry in build_manifest(self.src)["files"]}
        expected = {
            PLANNER: ("agent", True), CREATE_PROMPT: ("instruction", True), SKILL_MD: ("skill", True), p(SK, "agent-workflow", "wflib", "selftest.py"): ("skill", True),
            "README.md": ("doc", False), "QUICKSTART.md": ("doc", False), "project-context.example.md": ("example", False),
            "VERSION": ("meta", False), "history/known-versions.json": ("history", False), "history/legacy-1.5.2.zip": ("history", False),
        }
        for rel, (role, install) in expected.items():
            self.assertEqual((entries[rel]["role"], entries[rel]["install"]), (role, install), rel)
        text = (self.src / PLANNER).read_bytes()
        self.assertIn(b"\r\n", text)
        self.assertEqual(entries[PLANNER]["sha256"], normalized_sha256_bytes(text))
        self.assertEqual(entries[PLANNER]["bytes"], len(text.replace(b"\r\n", b"\n")))
        self.assertNotIn("binary", entries[PLANNER])
        archive = (self.src / "history" / "legacy-1.5.2.zip").read_bytes()
        self.assertEqual((entries["history/legacy-1.5.2.zip"]["sha256"], entries["history/legacy-1.5.2.zip"]["binary"]), (sha256_bytes(archive), True))
        self.assertEqual(entries["history/legacy-1.5.2.zip"]["bytes"], len(archive))

    def test_the_manifest_is_deterministic_sorted_and_carries_the_obsolete_list(self):
        first, second = build_manifest(self.src), build_manifest(self.src)
        self.assertEqual(first, second)
        paths = [entry["path"] for entry in first["files"]]
        self.assertEqual(paths, sorted(paths))
        self.assertEqual(first["manifest_version"], 1)
        self.assertEqual(first["method_version"], "2.0.0")
        self.assertEqual(first["obsolete"], known_versions()["obsolete"])
        self.assertEqual(json.loads((self.src / "MANIFEST.json").read_text(encoding="utf-8")), first)

    def test_newline_style_does_not_change_the_hashes(self):
        lf = build_source(self.base / "lf-template")
        for path in lf.rglob("*"):
            if path.is_file() and path.suffix in (".md", ".py", ".json", ".txt") or path.name == "VERSION":
                path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
        entries = lambda root: {entry["path"]: (entry["sha256"], entry["bytes"]) for entry in build_manifest(root)["files"]}  # noqa: E731
        self.assertEqual(entries(lf), entries(self.src))

    def test_skipped_and_generated_files_never_enter_the_manifest(self):
        write_files(self.src, {
            ".git/config": "x", "WORKFLOW_HANDOFFS/t/x.json": "{}", ".agent-workflow/install.json": "{}", p(SK, "agent-workflow", "__pycache__", "x.pyc"): "x",
            p(SK, "x", "mod.pyc"): "x", p(SK, "x", "SKILL.md.new"): "x", "Thumbs.db": "x", ".DS_Store": "x", "notes.tmp": "x",
        })
        listed = {entry["path"] for entry in build_manifest(self.src)["files"]}
        for rel in (".git/config", "WORKFLOW_HANDOFFS/t/x.json", ".agent-workflow/install.json", p(SK, "agent-workflow", "__pycache__", "x.pyc"),
                    p(SK, "x", "mod.pyc"), p(SK, "x", "SKILL.md.new"), "Thumbs.db", ".DS_Store", "notes.tmp", "MANIFEST.json"):
            self.assertNotIn(rel, listed, rel)
        self.assertEqual(check_manifest(self.src), [])

    def test_check_reports_stale_missing_and_extra_files(self):
        self.assertEqual(check_manifest(self.src), [])
        (self.src / SK / "approval-gate" / "SKILL.md").write_bytes(b"changed\n")
        (self.src / SK / "create-plan" / "SKILL.md").unlink()
        write_files(self.src, {p(SK, "added", "SKILL.md"): "new\n"})
        problems = check_manifest(self.src)
        self.assertIn("stale: %s (sha256, bytes differ)" % p(SK, "approval-gate", "SKILL.md"), problems)
        self.assertIn("missing: %s is listed in MANIFEST.json but not present in the template" % p(SK, "create-plan", "SKILL.md"), problems)
        self.assertIn("extra: %s is not listed in MANIFEST.json" % p(SK, "added", "SKILL.md"), problems)
        (self.src / "VERSION").write_text("2.0.1\n")
        self.assertTrue(any(item.startswith("stale: method_version") for item in check_manifest(self.src)))
        (self.src / "MANIFEST.json").unlink()
        self.assertEqual(len(check_manifest(self.src)), 1)
        self.assertTrue(check_manifest(self.src)[0].startswith("missing: MANIFEST.json"))
        (self.src / "MANIFEST.json").write_text("{not json")
        self.assertTrue(check_manifest(self.src)[0].startswith("stale:"))

    def test_a_template_without_version_or_a_missing_folder_is_blocked(self):
        (self.src / "VERSION").unlink()
        with self.assertRaises(WfError):
            build_manifest(self.src)
        with self.assertRaises(WfError):
            build_manifest(self.base / "nope")


# ===========================================================================
# the real template (skipped when it has no MANIFEST.json yet)
# ===========================================================================

@unittest.skipUnless(HAS_REAL_TEMPLATE, "real template (MANIFEST.json) not available")
class RealTemplateTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix="wf-real-")).resolve()
        self.addCleanup(shutil.rmtree, str(self.base), False, _force_remove)
        self.target = self.base / "project"
        self.target.mkdir()

    def installable(self):
        return [entry["path"] for entry in load_manifest(REAL_ROOT)["files"] if entry["install"]]

    def test_adopt_in_both_layouts_is_complete_and_idempotent(self):
        for name, layout in (("github", GITHUB), ("template", TEMPLATE)):
            with self.subTest(layout=name):
                shutil.rmtree(str(self.target), False, _force_remove)
                self.target.mkdir()
                plan = engine.plan_adopt(REAL_ROOT, self.target, {"layout": name})
                self.assertEqual(plan.exit_code, 0, plan.findings)
                engine.apply_plan(plan)
                for rel in self.installable():
                    expected = render_bytes(rel, (REAL_ROOT / rel).read_bytes(), layout)
                    self.assertEqual(normalized_sha256_bytes((self.target / installed_path(rel, layout)).read_bytes()), normalized_sha256_bytes(expected), rel)
                again = engine.plan_adopt(REAL_ROOT, self.target, {"layout": name})
                self.assertEqual({item.action for item in again.actions}, {"noop"})
                self.assertFalse(again.has_changes)

    def test_the_template_layout_installs_the_files_unchanged(self):
        engine.apply_plan(engine.plan_adopt(REAL_ROOT, self.target, {"layout": "template"}))
        for rel in self.installable():
            self.assertEqual((self.target / rel).read_bytes(), (REAL_ROOT / rel).read_bytes(), rel)

    def test_dry_run_rollback_and_uninstall(self):
        before = snapshot(self.target)
        plan = engine.plan_adopt(REAL_ROOT, self.target, {})
        self.assertEqual(snapshot(self.target), before)
        engine.apply_plan(plan)
        engine.apply_plan(engine.plan_uninstall(self.target))
        leftovers = sorted(rel for rel, data in snapshot(self.target, BACKUPS).items() if data is not None)
        self.assertEqual(leftovers, [".agent-workflow/adoption-report.md", ".agent-workflow/discovery.json", ".github/project-context.md"])
        engine.rollback(self.target, apply=True)
        engine.rollback(self.target, apply=True)
        self.assertEqual(snapshot(self.target, BACKUPS), before)

    def test_a_pristine_1_5_2_install_is_recognised_and_upgraded_without_touching_the_handoffs(self):
        archive_path = REAL_ROOT / "history" / "legacy-1.5.2.zip"
        if not archive_path.is_file():
            self.skipTest("history/legacy-1.5.2.zip not available")
        with zipfile.ZipFile(str(archive_path)) as archive:
            for name in archive.namelist():
                if name.split("/")[0] in ("agents", "instructions", "skills") and not name.endswith("/") and ".." not in name.split("/"):
                    path = self.target / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(archive.read(name))
        handoffs = {"WORKFLOW_HANDOFFS/old/brief.json": (SKILL_DIR / "handoff.example.json").read_text(encoding="utf-8")}
        write_files(self.target, handoffs, "\n")
        handoff_snapshot = snapshot(self.target / "WORKFLOW_HANDOFFS")
        before = snapshot(self.target)
        plan = engine.plan_upgrade(REAL_ROOT, self.target, {})
        self.assertTrue(plan.legacy["exact"])
        self.assertEqual((plan.legacy["label"], plan.legacy["modified"], plan.legacy["missing"]), ("1.5.2", 0, 0))
        self.assertEqual(plan.layout, TEMPLATE)
        engine.apply_plan(plan)
        for rel in self.installable():
            self.assertEqual(normalized_sha256_bytes((self.target / rel).read_bytes()), normalized_sha256_bytes((REAL_ROOT / rel).read_bytes()), rel)
        self.assertEqual(snapshot(self.target / "WORKFLOW_HANDOFFS"), handoff_snapshot)
        engine.rollback(self.target, apply=True)
        self.assertEqual(snapshot(self.target, BACKUPS), before)

    # ------------------------------------------------------------------ 2.0.0 copied by hand (no install.json)
    def copy_2_0_0(self, layout, rendered=False, modify=None):
        archive_path = REAL_ROOT / "history" / "legacy-2.0.0.zip"
        self.assertTrue(archive_path.is_file(), "history/legacy-2.0.0.zip is missing")
        with zipfile.ZipFile(str(archive_path)) as archive:
            for name in archive.namelist():
                if name.split("/")[0] in ("agents", "instructions", "skills"):
                    data = archive.read(name)
                    path = self.target / installed_path(name, layout)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(render_bytes(name, data, layout) if rendered else data)
        for rel, line in (modify or {}).items():
            with (self.target / installed_path(rel, layout)).open("ab") as stream:
                stream.write(line)

    def test_every_earlier_version_copied_by_hand_is_recognised(self):
        source = inst_state.load_source(REAL_ROOT)
        versions = [version for version in source.known_versions() if version != "1.5.2"]
        self.assertIn("2.2.0", versions)
        self.assertNotIn(source.version, versions)
        for version in versions:
            with self.subTest(version=version):
                shutil.rmtree(str(self.target), False, _force_remove)
                self.target.mkdir()
                for name in source.known_files(version):
                    if name.split("/")[0] in ("agents", "instructions", "skills"):
                        path = self.target / installed_path(name, GITHUB)
                        path.parent.mkdir(parents=True, exist_ok=True)
                        path.write_bytes(source.legacy_content(version, name))
                plan = engine.plan_upgrade(REAL_ROOT, self.target, {})
                self.assertEqual((plan.legacy["label"], plan.legacy["exact"], plan.legacy["modified"]), (version, True, 0))

    def test_a_2_0_0_copied_by_hand_is_recognised_and_upgraded(self):
        for layout, rendered in ((TEMPLATE, False), (GITHUB, False), (GITHUB, True)):
            with self.subTest(layout=layout.name, rendered=rendered):
                shutil.rmtree(str(self.target), False, _force_remove)
                self.target.mkdir()
                self.copy_2_0_0(layout, rendered)
                before = snapshot(self.target)
                plan = engine.plan_upgrade(REAL_ROOT, self.target, {})
                self.assertEqual((plan.legacy["label"], plan.legacy["exact"], plan.legacy["modified"]), ("2.0.0", True, 0))
                self.assertEqual(plan.exit_code, 0, plan.findings)
                self.assertNotIn("legacy-replace", {item.action for item in plan.actions})
                engine.apply_plan(plan)
                for rel in self.installable():
                    expected = render_bytes(rel, (REAL_ROOT / rel).read_bytes(), layout)
                    self.assertEqual(normalized_sha256_bytes((self.target / installed_path(rel, layout)).read_bytes()), normalized_sha256_bytes(expected), rel)
                engine.rollback(self.target, apply=True)
                self.assertEqual(snapshot(self.target, BACKUPS), before)

    def test_customized_files_of_a_2_0_0_copied_by_hand_are_kept(self):
        self.copy_2_0_0(TEMPLATE, modify={PLANNER: b"\nmy rule\n"})
        plan = engine.plan_upgrade(REAL_ROOT, self.target, {})
        self.assertEqual({item.path: item.action for item in plan.actions}[PLANNER], "conflict-new")
        engine.apply_plan(plan)
        self.assertTrue((self.target / PLANNER).read_bytes().endswith(b"my rule\n"))
        self.assertTrue((self.target / (PLANNER + ".new")).is_file())

    def test_adopting_in_other_folders_names_the_earlier_install(self):
        self.copy_2_0_0(TEMPLATE)
        plan = engine.plan_adopt(REAL_ROOT, self.target, {"layout": "github"})
        self.assertEqual(plan.exit_code, 1)
        self.assertTrue(any("wf upgrade" in item and "skills" in item for item in plan.findings), plan.findings)

    def test_adopting_in_other_folders_is_refused_on_apply_and_changes_nothing(self):
        self.copy_2_0_0(TEMPLATE)
        before = snapshot(self.target)
        code, out, err = run_cli("adopt", "--source", REAL_ROOT, "--target", self.target, "--layout", "github", "--apply")
        self.assertEqual(code, 1, out + err)
        self.assertIn("wf upgrade", out + err)
        self.assertEqual(snapshot(self.target), before)
        self.assertIn("(refused, nothing applied)", out)
        self.assertNotIn("Add --apply", out)
        self.assertIn("REFUSED: nothing was written", out)
        self.assertNotIn("(applied)", out)
        code, data, _ = cli_json("adopt", "--source", REAL_ROOT, "--target", self.target, "--layout", "github", "--apply")
        self.assertEqual(code, 1)
        self.assertEqual((data["dry_run"], data["refused"]), (True, True))
        self.assertNotIn("applied", data)
        self.assertEqual(snapshot(self.target), before)

    def leave_only(self, *categories):
        for category in ("agents", "instructions", "skills"):
            if category not in categories:
                shutil.rmtree(str(self.target / category), False, _force_remove)

    def refused(self, *places, args=("--layout", "github")):
        before = snapshot(self.target)
        code, data, _ = cli_json("adopt", "--source", REAL_ROOT, "--target", self.target, *args, "--apply")
        self.assertEqual((code, data.get("refused")), (1, True), data)
        self.assertEqual(snapshot(self.target), before)
        found = [item for item in data["findings"] if item.startswith(engine.SECOND_COPY)]
        self.assertEqual(len(found), 1, data["findings"])
        self.assertIn(": %s. This adoption" % "; ".join(places), found[0])
        self.assertIn("ADOPTION_GUIDE.md", found[0])
        self.assertNotIn("where it is", found[0])  # no short advice: the guide says what to name

    def warned(self, *places, options=None):
        """Agents or instructions alone may be of the project: a warning, never a refusal."""
        plan = engine.plan_adopt(REAL_ROOT, self.target, {"layout": "github"} if options is None else options)
        self.assertEqual(self.second_copy(plan), [])
        found = [item for item in plan.warnings if "look like the method" in item]
        self.assertEqual(len(found), 1 if places else 0, plan.warnings)
        if places:
            self.assertIn("(%s)" % "; ".join(places), found[0])
        return plan

    def test_adopting_next_to_any_leftover_folder_of_the_method_is_noticed(self):
        for categories in (("agents",), ("instructions",), ("skills",), ("agents", "instructions"), ("agents", "instructions", "skills")):
            with self.subTest(categories=categories):
                shutil.rmtree(str(self.target), False, _force_remove)
                self.target.mkdir()
                self.copy_2_0_0(TEMPLATE)
                self.leave_only(*categories)
                places = ["%s in %s" % (category, category) for category in categories]
                if "skills" in categories:
                    self.refused(*places)
                else:
                    self.warned(*places)

    def test_a_leftover_folder_is_seen_also_when_the_adopted_place_has_the_method(self):
        self.copy_2_0_0(TEMPLATE)
        self.copy_2_0_0(GITHUB)
        self.refused("agents in agents", "instructions in instructions", "skills in skills")
        self.leave_only("agents")
        self.warned("agents in agents")
        self.warned("agents in .github/agents", options={})

    NAMED = ("--agents-dir", ".github/agents", "--instructions-dir", ".github/instructions", "--skills-dir", ".github/skills", "--context-file")

    def test_an_upgrade_that_names_everything_touches_only_that_copy(self):
        """The command of ADOPTION_GUIDE.md, "An earlier copy in other folders", as a person types it."""
        self.copy_2_0_0(GITHUB)
        own = p("agents", "executor.agent.md")
        write_files(self.target, {own: "# mine\n", CTX: "rules\n"}, "\n")
        code, out, err = run_cli("upgrade", "--source", REAL_ROOT, "--target", self.target, *self.NAMED, CTX, "--apply")
        self.assertEqual(code, 0, out + err)
        self.assertEqual([path.name for path in (self.target / "agents").iterdir()], ["executor.agent.md"])
        self.assertEqual((self.target / own).read_text(encoding="utf-8"), "# mine\n")
        self.assertFalse((self.target / ".github" / CTX).exists())
        self.assertNotIn(".github/" + CTX, (self.target / ".github" / "agents" / "executor.agent.md").read_text(encoding="utf-8"))

    def test_adopting_in_place_records_the_harness_of_an_earlier_copy(self):
        adopt = ("adopt", "--source", REAL_ROOT, "--target", self.target, *self.NAMED, ".github/" + CTX, "--harness", "copilot", "--apply")
        self.assertEqual(run_cli(*adopt)[0], 0)
        shutil.rmtree(str(self.target / ".agent-workflow"), False, _force_remove)
        before = snapshot(self.target / ".github")
        self.assertEqual(run_cli(*adopt)[0], 0)
        self.assertEqual(snapshot(self.target / ".github"), before)
        plan = engine.plan_upgrade(REAL_ROOT, self.target, {})
        self.assertEqual((plan.harness, plan.has_changes), ("copilot", False))

    def test_a_refusal_names_no_version_and_ends_with_the_finding(self):
        self.copy_2_0_0(TEMPLATE)
        write_files(self.target, {".github/skills/agent-workflow/SKILL.md": "# very old\n"}, "\n")
        code, out, err = run_cli("adopt", "--source", REAL_ROOT, "--target", self.target, "--layout", "template", "--apply")
        self.assertEqual(code, 1, out + err)
        lines = out.strip().splitlines()
        finding = [line for line in lines if engine.SECOND_COPY in line]
        self.assertEqual(len(finding), 1, out)
        self.assertNotIn("2.0.0", finding[0])  # the version of the other copy
        self.assertTrue(lines[-1].startswith("REFUSED: nothing was written"), lines[-1])
        self.assertIn("finding above", lines[-1])
        self.assertNotIn("wf upgrade", lines[-1])

    def test_agents_of_the_project_do_not_stop_an_adoption_and_are_kept(self):
        mine = {p(".claude", "agents", name + ".agent.md"): "# mine\n" for name in ("executor", "planner")}
        write_files(self.target, mine, "\n")
        code, out, err = run_cli("adopt", "--source", REAL_ROOT, "--target", self.target, "--layout", "github", "--apply")
        self.assertEqual(code, 0, out + err)
        self.assertIn("WARNING: files that look like the method", out)
        for rel in mine:
            self.assertEqual((self.target / rel).read_text(encoding="utf-8"), "# mine\n")

    def second_copy(self, plan):
        return [item for item in plan.findings if item.startswith(engine.SECOND_COPY)]

    def test_one_install_in_two_places_is_not_called_two_copies(self):
        self.copy_2_0_0(TEMPLATE)
        (self.target / ".github").mkdir()
        shutil.move(str(self.target / "agents"), str(self.target / ".github" / "agents"))
        self.refused("instructions in instructions", "skills in skills")
        self.warned(options={})
        self.assertEqual(engine.plan_upgrade(REAL_ROOT, self.target, {}).layout.agents, ".github/agents")

    def test_a_file_of_the_project_with_the_name_of_a_marker_is_not_an_install(self):
        for place in (".github", ".claude"):
            for options in ({}, {"layout": "github"}, {"layout": "template"}):
                with self.subTest(place=place, options=options):
                    shutil.rmtree(str(self.target), False, _force_remove)
                    write_files(self.target, {place + "/agents/executor.agent.md": "# my own executor agent\n"}, "\n")
                    self.warned(options=options)

    def test_a_copy_of_this_version_made_by_hand_is_recognised(self):
        for name in ("agents", "instructions"):
            shutil.copytree(str(REAL_ROOT / name), str(self.target / name))
        self.warned("agents in agents", "instructions in instructions")

    def customize(self, *folders):
        for folder in folders:
            for path in (self.target / folder).rglob("*.md"):
                path.write_bytes(path.read_bytes() + b"\nmy rule\n")

    def test_a_customized_or_older_copy_is_recognised_by_its_names(self):
        self.copy_2_0_0(TEMPLATE)
        self.customize("agents", "instructions", "skills")
        self.leave_only("agents", "instructions")
        self.warned("agents in agents", "instructions in instructions")

    def test_agents_of_another_harness_are_recognised(self):
        code, out, err = run_cli("adopt", "--source", REAL_ROOT, "--target", self.target, "--layout", "github", "--harness", "copilot", "--apply")
        self.assertEqual(code, 0, out + err)
        for rel in (".agent-workflow", ".github/skills", ".github/instructions"):
            shutil.rmtree(str(self.target / rel), False, _force_remove)
        self.warned("agents in .github/agents", options={"layout": "template"})

    def test_upgrade_takes_the_first_copy_unless_a_layout_is_named(self):
        self.copy_2_0_0(TEMPLATE)
        self.leave_only("agents", "instructions")
        self.copy_2_0_0(GITHUB)
        (self.target / ".github" / "instructions" / "mcp-integration.instructions.md").unlink()
        self.assertEqual(engine.plan_upgrade(REAL_ROOT, self.target, {}).layout.agents, "agents")
        self.assertEqual(engine.plan_upgrade(REAL_ROOT, self.target, {"layout": "github"}).layout, GITHUB)

    def test_a_leftover_without_its_main_file_is_not_noticed(self):
        self.copy_2_0_0(TEMPLATE)
        self.leave_only("agents")
        (self.target / "agents" / "executor.agent.md").unlink()
        self.warned()

    def test_a_folder_with_one_link_and_old_files_is_another_copy(self):
        self.copy_2_0_0(TEMPLATE)
        self.copy_2_0_0(GITHUB)
        for category, name in (("skills", "agent-workflow"), ("agents", "planner.agent.md")):
            path = self.target / category / name
            shutil.rmtree(str(path), False, _force_remove) if path.is_dir() else path.unlink()
            try:
                os.symlink(str(self.target / ".github" / category / name), str(path), target_is_directory=category == "skills")
            except (OSError, NotImplementedError) as error:
                self.skipTest("symbolic links not available: %s" % error)
        self.refused("agents in agents", "instructions in instructions", "skills in skills")
        shutil.rmtree(str(self.target / "skills"), False, _force_remove)
        self.warned("agents in agents", "instructions in instructions")

    def test_a_main_skill_whose_file_is_a_link_does_not_hide_old_skills(self):
        self.copy_2_0_0(GITHUB)
        main, name = p("skills", "agent-workflow", "SKILL.md"), p("skills", "create-plan", "SKILL.md")
        (self.target / ".claude" / main).parent.mkdir(parents=True)
        try:
            os.symlink(str(self.target / ".github" / main), str(self.target / ".claude" / main))
        except (OSError, NotImplementedError) as error:
            self.skipTest("symbolic links not available: %s" % error)
        self.warned()  # only a link: nothing to say
        (self.target / ".claude" / name).parent.mkdir()
        shutil.copyfile(str(self.target / ".github" / name), str(self.target / ".claude" / name))
        self.refused("skills in .claude/skills")

    def test_a_skill_of_the_project_with_a_name_of_the_method_is_kept_by_the_way_of_the_guide(self):
        own = ".claude/" + p("skills", "create-plan", "SKILL.md")
        for harness in ("local", "copilot"):
            with self.subTest(harness=harness):
                shutil.rmtree(str(self.target), False, _force_remove)
                self.target.mkdir()
                args = ("adopt", "--source", REAL_ROOT, "--target", self.target, "--layout", "github", "--harness", harness, "--apply")
                self.assertEqual(run_cli(*args)[0], 0)
                shutil.rmtree(str(self.target / ".agent-workflow"), False, _force_remove)  # as copied by hand
                (self.target / ".github" / CTX).unlink()
                write_files(self.target, {own: "# my own skill\n"}, "\n")
                link = self.target / ".claude" / "skills" / "agent-workflow"
                try:
                    os.symlink(str(self.target / ".github" / "skills" / "agent-workflow"), str(link), target_is_directory=True)
                except (OSError, NotImplementedError) as error:
                    self.skipTest("symbolic links not available: %s" % error)
                self.refused("skills in .claude/skills", args=("--layout", "github", "--harness", harness))  # it cannot tell whose they are
                link.unlink()
                code, out, err = run_cli(*args)
                self.assertEqual(code, 0, out + err)
                os.symlink(str(self.target / ".github" / "skills" / "agent-workflow"), str(link), target_is_directory=True)
                self.assertEqual((self.target / own).read_bytes(), b"# my own skill\n")
                self.assertTrue((self.target / ".github" / CTX).is_file())
                state = json.loads((self.target / ".agent-workflow" / "install.json").read_text(encoding="utf-8"))
                self.assertEqual(state["harness"], harness)
                plan = engine.plan_upgrade(REAL_ROOT, self.target, {})
                self.assertEqual((plan.has_changes, plan.findings), (False, []))

    def test_a_partial_install_in_use_is_upgraded_where_it_is(self):
        self.copy_2_0_0(TEMPLATE, modify={PLANNER: b"\nmy rule\n"})
        self.leave_only("agents", "skills")
        plan = engine.plan_upgrade(REAL_ROOT, self.target, {"agents_dir": "agents", "instructions_dir": "instructions", "skills_dir": "skills", "context_file": CTX})
        actions = {item.path: item.action for item in plan.actions}
        self.assertEqual(actions[PLANNER], "conflict-new")
        self.assertEqual(actions[p("instructions", "create-prompt.instructions.md")], "add")

    def test_links_to_single_files_or_skills_are_no_second_copy(self):
        self.copy_2_0_0(GITHUB)
        for category in ("agents", "skills"):
            (self.target / ".claude" / category).mkdir(parents=True)
            for path in (self.target / ".github" / category).iterdir():
                try:
                    os.symlink(str(path), str(self.target / ".claude" / category / path.name), target_is_directory=path.is_dir())
                except (OSError, NotImplementedError) as error:
                    self.skipTest("symbolic links not available: %s" % error)
        for options in ({"layout": "github"}, {}):
            with self.subTest(options=options):
                self.warned(options=options)

    def test_a_whole_install_is_adopted_in_place_without_a_layout(self):
        for layout in (TEMPLATE, GITHUB):
            with self.subTest(layout=layout.name):
                shutil.rmtree(str(self.target), False, _force_remove)
                self.target.mkdir()
                self.copy_2_0_0(layout)
                self.assertEqual(self.second_copy(engine.plan_adopt(REAL_ROOT, self.target, {})), [])

    def test_a_link_to_the_adopted_folder_is_no_second_copy(self):
        self.copy_2_0_0(GITHUB)
        (self.target / ".claude").mkdir()
        try:
            os.symlink(os.path.join("..", ".github", "skills"), str(self.target / ".claude" / "skills"), target_is_directory=True)
        except (OSError, NotImplementedError) as error:
            self.skipTest("symbolic links not available: %s" % error)
        for options in ({"layout": "github"}, {}):
            with self.subTest(options=options):
                self.warned(options=options)

    def test_adopting_where_the_method_is_and_nowhere_else_is_not_refused(self):
        self.copy_2_0_0(GITHUB)
        plan = engine.plan_adopt(REAL_ROOT, self.target, {"layout": "github"})
        self.assertFalse([item for item in plan.findings if item.startswith(engine.SECOND_COPY)], plan.findings)

    def test_adopting_next_to_other_agents_is_no_finding(self):
        write_files(self.target, {PLANNER: "# my own agent\n", p(SK, "mine", "SKILL.md"): "# mine\n"}, "\n")
        self.assertEqual(engine.plan_adopt(REAL_ROOT, self.target, {"layout": "github"}).findings, [])


if __name__ == "__main__":
    unittest.main()
