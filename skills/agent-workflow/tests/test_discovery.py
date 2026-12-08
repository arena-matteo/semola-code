"""Tests for wflib.discovery and the detector registry: neutral fixtures, read-only behaviour, custom detectors,
the fallback for unknown projects, and the context/report drafts.

Layout tokens (a category directory followed by a slash and a name) are never written literally here: this file is
rendered when the skill is installed in another layout.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wflib import discovery as D  # noqa: E402
from wflib import inst_match as M  # noqa: E402
from wflib import inst_registry as R  # noqa: E402
from wflib.common import WfError  # noqa: E402
from wflib.layout import GITHUB, TEMPLATE  # noqa: E402

GIT = shutil.which("git")
DETECTORS = ".agent-workflow/detectors.json"


def _force_remove(function, path, _info):
    os.chmod(path, stat.S_IWRITE)
    function(path)


def tree_digest(root: Path, skip_git: bool = False) -> str:
    """Digest of every file (path + content) below ``root``."""
    digest = hashlib.sha256()
    for current, dirs, files in os.walk(str(root)):
        dirs.sort()
        if skip_git:
            dirs[:] = [name for name in dirs if name != ".git"]
        for name in sorted(files):
            full = Path(current) / name
            digest.update(full.relative_to(root).as_posix().encode("utf-8") + b"\0")
            digest.update(full.read_bytes() + b"\0")
        for name in dirs:
            digest.update(("dir:" + (Path(current) / name).relative_to(root).as_posix()).encode("utf-8") + b"\0")
    return digest.hexdigest()


class TreeCase(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="wf-disc-"))
        self.addCleanup(shutil.rmtree, str(self.root), False, _force_remove)

    def make(self, files, root=None):
        base = root or self.root
        for rel, content in files.items():
            path = base / rel
            if rel.endswith("/"):
                path.mkdir(parents=True, exist_ok=True)
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content if isinstance(content, bytes) else content.encode("utf-8"))
        return base

    def stacks(self):
        return {stack["id"]: stack for stack in D.discover(self.root)["stacks"]}

    def custom(self, detectors, version=1):
        self.make({DETECTORS: json.dumps({"version": version, "detectors": detectors})})


def checks_of(stack):
    return {check["id"]: (check["command"], check["confidence"]) for check in stack["checks"]}


# ===========================================================================
# the registry and its matching engine
# ===========================================================================

class RegistryTests(unittest.TestCase):
    def test_the_built_in_table_is_sound(self):
        self.assertEqual(M.validate_registry(R.BUILTIN_DETECTORS), [])
        ids = [entry["id"] for entry in R.BUILTIN_DETECTORS]
        self.assertEqual(len(ids), len(set(ids)))

    def test_mainstream_ecosystems_are_covered(self):
        wanted = {
            "node", "python", "dotnet", "java", "android", "kotlin", "swift", "rust", "go", "cmake", "make", "meson", "bazel",
            "ruby", "php", "dart", "flutter", "elixir", "scala", "r", "julia", "docker", "terraform", "kubernetes", "helm",
            "ansible", "mkdocs", "sphinx", "docusaurus", "notebooks", "just", "task",
        }
        self.assertEqual(wanted - {entry["id"] for entry in R.BUILTIN_DETECTORS}, set())

    def test_every_entry_carries_checks_with_valid_confidence_only(self):
        for entry in R.BUILTIN_DETECTORS:
            for check in entry["checks"]:
                with self.subTest(entry=entry["id"], check=check["id"]):
                    self.assertIn(check["confidence"], ("high", "medium", "low"))
                    self.assertTrue(check["command"].strip())

    def test_the_validator_catches_mistakes_in_a_table_row(self):
        bad = {
            "unknown placeholder": {"id": "x", "markers": ["a"], "checks": [{"id": "c", "command": "run {nothing}", "confidence": "low"}]},
            "unknown variable in a condition": {"id": "x", "markers": ["a"], "when": {"var": "missing"}},
            "unknown condition": {"id": "x", "markers": ["a"], "when": {"anything": 1}},
            "bad regex": {"id": "x", "markers": ["a"], "when": {"text": {"files": ["a"], "regex": "("}}},
            "bad variable": {"id": "x", "markers": ["a"], "vars": {"v": {"nothing": 1}}},
            "unknown key": {"id": "x", "markers": ["a"], "surprise": True},
        }
        for label, entry in bad.items():
            with self.subTest(label):
                self.assertTrue(M.validate_registry([entry]), label)


class GlobTests(unittest.TestCase):
    def index(self, *paths):
        index = M.Index()
        for path in paths:
            index.add(path.rstrip("/"), path.endswith("/"))
        return index

    def test_star_stays_inside_one_segment_and_double_star_spans_segments(self):
        index = self.index("a.tf", "infra/", "infra/main.tf", "infra/mods/", "infra/mods/net.tf", "notes.txt")
        self.assertEqual(index.glob("*.tf"), ["a.tf"])
        self.assertEqual(index.glob("*/*.tf"), ["infra/main.tf"])
        self.assertEqual(index.glob("**/*.tf"), ["a.tf", "infra/main.tf", "infra/mods/net.tf"])
        self.assertEqual(index.glob("infra/**"), ["infra/main.tf", "infra/mods", "infra/mods/net.tf"])

    def test_matching_is_case_insensitive_and_keeps_the_actual_spelling(self):
        index = self.index("README.MD", "Docs/", "Docs/Guide.Md")
        self.assertEqual(index.glob("readme.md"), ["README.MD"])
        self.assertEqual(index.glob("docs/*.md"), ["Docs/Guide.Md"])

    def test_a_trailing_slash_means_folders_only(self):
        index = self.index("tests/", "tests.txt", "spec")
        self.assertEqual(index.glob("tests*"), ["tests", "tests.txt"])
        self.assertEqual(index.glob("tests*/"), ["tests"])
        self.assertEqual(index.glob("spec/"), [])

    def test_question_mark_and_classes(self):
        index = self.index("a1.txt", "a2.txt", "ab.txt", "a10.txt")
        self.assertEqual(index.glob("a?.txt"), ["a1.txt", "a2.txt", "ab.txt"])
        self.assertEqual(index.glob("a[12].txt"), ["a1.txt", "a2.txt"])
        self.assertEqual(index.glob("a[!12].txt"), ["ab.txt"])

    def test_unusable_globs_are_rejected_or_match_nothing(self):
        for bad in ("../x", "a/../b", "/abs", "C:/x", "C:\\x", "", "  ", "a\x00b", "x" * 300, "**/a/**/b/**", None, 5):
            with self.subTest(bad=bad):
                self.assertIsNotNone(M.check_glob(bad))
                self.assertEqual(self.index("a").glob(bad), [])

    def test_leading_dot_slash_and_backslashes_are_normalised(self):
        index = self.index("docs/", "docs/a.md")
        self.assertEqual(index.glob("./docs/a.md"), ["docs/a.md"])
        self.assertEqual(index.glob("docs\\a.md"), ["docs/a.md"])

    def test_the_index_is_breadth_first_capped_and_skips_links_and_vendor_folders(self):
        root = Path(tempfile.mkdtemp(prefix="wf-idx-"))
        self.addCleanup(shutil.rmtree, str(root), False, _force_remove)
        for rel in ("a/b/c/d/e/f/deep.tf", "node_modules/x/y.tf", "top.tf", "a/mid.tf"):
            (root / rel).parent.mkdir(parents=True, exist_ok=True)
            (root / rel).write_text("x")
        index = M.build_index(root, D.VENDOR_DIR_NAMES)
        self.assertEqual(index.glob("**/*.tf"), ["a/mid.tf", "top.tf"])  # too deep / vendored: not seen
        self.assertTrue(index.is_dir("node_modules"))  # the folder itself is listed (it may be protected)
        with mock.patch.object(M, "MARKER_MAX_ENTRIES", 3):
            small = M.build_index(root, D.VENDOR_DIR_NAMES)
        self.assertTrue(small.truncated)
        self.assertIn("top.tf", small.glob("*.tf"))  # shallow levels come first


class EvaluatorTests(TreeCase):
    """The small condition and variable language of the built-in entries, exercised on a throw-away entry."""

    def run_entry(self, entry, files):
        self.make(files)
        index = M.build_index(self.root, D.VENDOR_DIR_NAMES)
        outcome = M.match_entry(entry, index, self.root, templated=True)
        return None if outcome is None else outcome[0]

    def entry(self, **fields):
        base = {"id": "demo", "markers": ["main.cfg"], "checks": []}
        base.update(fields)
        return base

    def test_the_first_applicable_check_per_id_wins(self):
        entry = self.entry(checks=[
            {"id": "t", "command": "first", "confidence": "high", "when": {"exists": "a.txt"}},
            {"id": "t", "command": "second", "confidence": "medium", "when": {"exists": "b.txt"}},
            {"id": "t", "command": "third", "confidence": "low"},
        ])
        self.assertEqual(self.run_entry(entry, {"main.cfg": "", "b.txt": ""})["checks"][0]["command"], "second")

    def test_placeholders_use_variables_and_conditions_can_test_them(self):
        entry = self.entry(vars={
            "tool": {"first": [[{"exists": "yarn.lock"}, "yarn"]], "default": "npm"},
            "name": {"json": ["main.cfg", "meta.name"], "limit": 5},
            "all": {"json": ["main.cfg", "meta.list"]},
        }, checks=[
            {"id": "run", "command": "{tool} run {name}", "confidence": "high", "note": "{all}", "when": {"var": "name", "contains": "DEM"}},
        ])
        stack = self.run_entry(entry, {"main.cfg": json.dumps({"meta": {"name": " demonstration ", "list": ["a", "b"]}})})
        self.assertEqual(stack["checks"], [{"id": "run", "command": "npm run demon", "confidence": "high", "note": "a; b"}])

    def test_labels_find_and_count(self):
        entry = self.entry(vars={
            "found": {"labels": [[{"exists": "a.txt"}, "A"], [{"exists": "b.txt"}, "B"], [{"exists": "c.txt"}, "C"]], "sep": "+"},
            "first_doc": {"find": {"paths": ["*/doc.md", "doc.md"], "parent": True}},
            "named": {"find": {"paths": ["*.proj"], "name_has": ["test"], "text_has": ["magic"]}},
        }, checks=[
            {"id": "x", "command": "go {first_doc} {named} {found}", "confidence": "low", "when": {"count": {"paths": ["*.txt"], "at_least": 2}}},
        ])
        stack = self.run_entry(entry, {"main.cfg": "", "a.txt": "", "c.txt": "", "z/doc.md": "", "one.proj": "has MAGIC inside", "two.proj": ""})
        self.assertEqual(stack["checks"][0]["command"], "go z one.proj A+C")

    def test_text_conditions_never_use_binary_content(self):
        entry = self.entry(checks=[{"id": "x", "command": "go", "confidence": "low", "when": {"text": {"files": ["data.bin"], "contains": ["needle"]}}}])
        self.assertEqual(self.run_entry(entry, {"main.cfg": "", "data.bin": b"\x00\x01needle"})["checks"], [])
        self.assertEqual(len(self.run_entry(entry, {"main.cfg": "", "data.bin": b"plain needle"})["checks"]), 1)

    def test_a_self_referencing_variable_does_not_loop(self):
        entry = self.entry(vars={"loop": {"first": [[{"var": "loop"}, "{loop}"]], "default": "end"}}, checks=[
            {"id": "x", "command": "go {loop}", "confidence": "low"}])
        self.assertEqual(self.run_entry(entry, {"main.cfg": ""})["checks"][0]["command"], "go end")

    def test_min_matches_and_the_entry_condition(self):
        entry = self.entry(markers=["a.txt", "b.txt"], min_matches=2, when={"not": {"exists": "stop.txt"}})
        self.assertIsNone(self.run_entry(entry, {"a.txt": ""}))
        self.assertIsNotNone(self.run_entry(entry, {"b.txt": ""}))
        self.assertIsNone(self.run_entry(entry, {"stop.txt": ""}))

    def test_protected_double_star_names_are_pruned_at_any_depth(self):
        self.make({"main.cfg": "", "gen/out/a.txt": "x", "keep/src/b.txt": "x", "keep/out/c.txt": "x", "out/d.txt": "x"})
        index = M.build_index(self.root, D.VENDOR_DIR_NAMES)
        stack, names = M.match_entry(self.entry(protected_paths=["**/out/"]), index, self.root, templated=False)
        self.assertEqual(stack["protected_paths"], ["gen/out/", "keep/out/", "out/"])
        self.assertEqual(names, {"out"})
        scan = D.scan_tree(self.root, [], prune_names=names)
        self.assertEqual(scan["size"]["files"], 2)  # main.cfg and keep/src/b.txt


# ===========================================================================
# project types
# ===========================================================================

class GenericStackTests(TreeCase):
    def test_node_with_scripts_and_lockfile(self):
        self.make({
            "package.json": json.dumps({"scripts": {"test": "jest", "build": "tsc", "lint": "eslint ."}}),
            "package-lock.json": "{}", "node_modules/dep/index.js": "x", "src/index.js": "x", "tests/a.test.js": "x",
        })
        result = D.discover(self.root)
        stack = result["stacks"][0]
        self.assertEqual(stack["id"], "node")
        self.assertEqual(stack["evidence"], ["package.json", "package-lock.json"])
        self.assertEqual(checks_of(stack), {"test": ("npm test", "high"), "build": ("npm run build", "high"), "lint": ("npm run lint", "medium")})
        self.assertEqual(stack["checks"][0]["note"], "scripts.test: jest")
        self.assertEqual(stack["protected_paths"], ["node_modules/"])
        self.assertEqual({item["language"]: item["files"] for item in result["languages"]}, {"JavaScript": 2})

    def test_node_package_manager_follows_lockfile_and_placeholder_script_is_low(self):
        self.make({"package.json": json.dumps({"scripts": {"test": 'echo "Error: no test specified" && exit 1'}}), "yarn.lock": ""})
        check = self.stacks()["node"]["checks"][0]
        self.assertEqual((check["command"], check["confidence"]), ("yarn test", "low"))

    def test_node_yarn_runs_scripts_without_the_run_word(self):
        self.make({"package.json": json.dumps({"scripts": {"build": "tsc"}}), "yarn.lock": ""})
        self.assertEqual(checks_of(self.stacks()["node"]), {"build": ("yarn build", "high")})
        self.make({"package.json": json.dumps({"scripts": {"build": "tsc"}}), "pnpm-lock.yaml": ""})
        self.assertEqual(checks_of(self.stacks()["node"]), {"build": ("pnpm run build", "high")})

    def test_typescript_without_scripts_suggests_a_type_check(self):
        self.make({"package.json": json.dumps({"devDependencies": {"typescript": "^5"}}), "tsconfig.json": "{}"})
        stack = self.stacks()["node"]
        self.assertEqual(checks_of(stack), {"typecheck": ("npx tsc --noEmit", "medium")})
        self.assertIn("tsconfig.json", stack["evidence"])

    def test_node_with_broken_package_json_does_not_crash(self):
        self.make({"package.json": "{not json"})
        self.assertEqual(self.stacks()["node"]["checks"], [])

    def test_python_with_pytest_configuration(self):
        self.make({
            "pyproject.toml": "[tool.pytest.ini_options]\naddopts = '-q'\n", "src/app.py": "x", "tests/test_app.py": "x",
            ".venv/lib/site.py": "x", "requirements.txt": "requests\n",
        })
        result = D.discover(self.root)
        stack = result["stacks"][0]
        self.assertEqual(stack["id"], "python")
        self.assertEqual(stack["checks"][0]["command"], "python -m pytest")
        self.assertEqual(stack["checks"][0]["confidence"], "high")
        self.assertIn("pyproject.toml [tool.pytest]", stack["checks"][0]["note"])
        self.assertEqual(stack["protected_paths"], [".venv/"])
        self.assertEqual({item["language"]: item["files"] for item in result["languages"]}, {"Python": 2})
        self.assertIn("tests", result["test_dirs"])

    def test_python_unittest_fallback_and_declared_pytest(self):
        self.make({"setup.py": "", "tests/test_x.py": "import unittest"})
        check = self.stacks()["python"]["checks"][0]
        self.assertEqual((check["command"], check["confidence"]), ("python -m unittest discover", "medium"))
        self.make({"requirements-dev.txt": "pytest>=7\n"})
        check = self.stacks()["python"]["checks"][0]
        self.assertEqual((check["command"], check["confidence"]), ("python -m pytest", "high"))

    def test_python_without_tests_has_no_check(self):
        self.make({"requirements.txt": "requests\n", "app.py": "x"})
        self.assertEqual(self.stacks()["python"]["checks"], [])

    def test_dotnet_solution_and_test_project(self):
        self.make({
            "App.sln": "", "src/App/App.csproj": "<Project/>", "tests/App.Tests/App.Tests.csproj": "<Project/>",
            "src/App/Program.cs": "x", "bin/Debug/a.dll": b"MZ", "obj/b": "x",
        })
        stack = self.stacks()["dotnet"]
        self.assertEqual(checks_of(stack), {"build": ("dotnet build", "medium"), "test": ("dotnet test", "high")})
        self.assertEqual(stack["checks"][1]["note"], "test project: tests/App.Tests/App.Tests.csproj")
        self.assertEqual(stack["protected_paths"], ["bin/", "obj/"])
        self.assertIn("App.sln", stack["evidence"])

    def test_dotnet_nested_projects_only_name_the_target(self):
        self.make({"a/One.csproj": "<Project/>", "b/Two.csproj": "<Project/>"})
        check = {check["id"]: check for check in self.stacks()["dotnet"]["checks"]}["test"]
        self.assertEqual(check["command"], "dotnet test a/One.csproj")
        self.assertEqual(check["confidence"], "low")

    def test_dotnet_test_sdk_reference_marks_a_test_project(self):
        self.make({"a/One.csproj": "<Project/>", "b/Checks.csproj": '<PackageReference Include="Microsoft.NET.Test.Sdk" />'})
        check = {check["id"]: check for check in self.stacks()["dotnet"]["checks"]}["test"]
        self.assertEqual((check["command"], check["confidence"]), ("dotnet test b/Checks.csproj", "high"))  # the test project is named
        self.assertIn("b/Checks.csproj", check["note"])

    def test_dotnet_nested_build_folders_are_protected_and_not_counted(self):
        self.make({"App.sln": "", "src/App/App.csproj": "<Project/>", "src/App/Program.cs": "x", "src/App/obj/Gen.cs": "x", "src/App/bin/x.dll": b"MZ"})
        result = D.discover(self.root)
        self.assertEqual(result["stacks"][0]["protected_paths"], ["src/App/bin/", "src/App/obj/"])
        self.assertEqual({item["language"]: item["files"] for item in result["languages"]}, {"C#": 1})

    def test_rust_go_java_cmake(self):
        self.make({
            "Cargo.toml": "[package]", "Cargo.lock": "", "target/debug/x": "x", "go.mod": "module x", "pom.xml": "<project/>",
            "mvnw": "", "build.gradle.kts": "", "CMakeLists.txt": "project(x)\nenable_testing()\n", "build/CMakeCache.txt": "x",
            "cmake-build-debug/x": "x",
        })
        stacks = self.stacks()
        self.assertEqual([check["command"] for check in stacks["rust"]["checks"]], ["cargo test", "cargo build"])
        self.assertEqual(stacks["rust"]["protected_paths"], ["target/"])
        self.assertEqual(stacks["go"]["checks"][0]["command"], "go test ./...")
        java = {check["id"]: check["command"] for check in stacks["java"]["checks"]}
        self.assertEqual(java, {"test": "mvn test", "test-gradle": "gradle test"})
        self.assertIn("mvnw", stacks["java"]["checks"][0]["note"])
        cmake = {check["id"]: check["command"] for check in stacks["cmake"]["checks"]}
        self.assertIn("ctest", cmake["test"])
        self.assertEqual(stacks["cmake"]["protected_paths"], ["build/", "cmake-build-debug/"])

    def test_gradle_alone_is_the_test_command(self):
        self.make({"build.gradle": "", "gradlew": ""})
        check = self.stacks()["java"]["checks"][0]
        self.assertEqual((check["id"], check["command"], check["confidence"]), ("test", "gradle test", "medium"))
        self.assertIn("gradlew", check["note"])

    def test_cmake_without_enable_testing_has_no_test_check(self):
        self.make({"CMakeLists.txt": "project(x)\n"})
        self.assertEqual([check["id"] for check in self.stacks()["cmake"]["checks"]], ["build"])

    def test_cmake_testing_in_a_tests_folder_is_found(self):
        self.make({"CMakeLists.txt": "project(x)\n", "tests/CMakeLists.txt": "include(CTest)\n"})
        self.assertIn("test", checks_of(self.stacks()["cmake"]))

    def test_stack_order_follows_the_table(self):
        self.make({"package.json": "{}", "go.mod": "", "Cargo.toml": "", "setup.py": "", "mkdocs.yml": ""})
        self.assertEqual([stack["id"] for stack in D.discover(self.root)["stacks"]], ["node", "python", "rust", "go", "mkdocs"])


# (case, files, stack id, expected checks of that stack)
ECOSYSTEMS = [
    ("android", {"settings.gradle.kts": "", "app/build.gradle.kts": "", "app/src/main/AndroidManifest.xml": "<manifest/>"}, "android",
     {"test": ("gradle testDebugUnitTest", "medium"), "lint": ("gradle lintDebug", "low"),
      "test-instrumented": ("gradle connectedDebugAndroidTest", "low")}),
    ("kotlin", {"build.gradle.kts": "", "src/main/kotlin/Main.kt": "fun main() {}"}, "kotlin", {}),
    ("swift package", {"Package.swift": "// swift-tools-version:5.9", "Tests/AppTests/AppTests.swift": "x", ".build/debug/x": "x"}, "swift",
     {"build": ("swift build", "medium"), "test": ("swift test", "high")}),
    ("swift project", {"App.xcodeproj/project.pbxproj": "x"}, "swift",
     {"test": ("xcodebuild test -project App.xcodeproj -scheme <scheme> -destination <destination>", "low")}),
    ("ruby", {"Gemfile": "source 'https://rubygems.org'", "spec/a_spec.rb": "x", ".bundle/config": "x"}, "ruby", {"test": ("bundle exec rspec", "high")}),
    ("php", {"composer.json": json.dumps({"scripts": {"test": "phpunit --colors"}}), "vendor/autoload.php": "x"}, "php",
     {"test": ("composer test", "high")}),
    ("php phpunit file", {"composer.json": "{}", "phpunit.xml.dist": "<phpunit/>"}, "php", {"test": ("vendor/bin/phpunit", "medium")}),
    ("dart", {"pubspec.yaml": "name: demo\nenvironment:\n  sdk: '>=3.0.0 <4.0.0'\n", "test/demo_test.dart": "x"}, "dart",
     {"test": ("dart test", "high"), "lint": ("dart analyze", "medium")}),
    ("flutter", {"pubspec.yaml": "name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n"}, "flutter",
     {"test": ("flutter test", "medium"), "lint": ("flutter analyze", "medium")}),
    ("elixir", {"mix.exs": "defmodule X.MixProject do end", "_build/dev/x": "x", "deps/y/z": "x"}, "elixir",
     {"test": ("mix test", "high"), "lint": ("mix format --check-formatted", "medium")}),
    ("scala", {"build.sbt": "name := \"x\"", "target/x": "x"}, "scala", {"test": ("sbt test", "high"), "build": ("sbt compile", "medium")}),
    ("r package", {"DESCRIPTION": "Package: demo\nVersion: 1.0\n", "tests/testthat/test-a.R": "x"}, "r",
     {"test": ('Rscript -e "testthat::test_local()"', "medium"), "check": ('Rscript -e "devtools::check()"', "low")}),
    ("r project", {"renv.lock": "{}"}, "r", {}),
    ("julia", {"Project.toml": 'name = "Demo"', "test/runtests.jl": "x"}, "julia", {"test": ('julia --project -e "using Pkg; Pkg.test()"', "high")}),
    ("docker image", {"Dockerfile": "FROM scratch"}, "docker", {"build": ("docker build .", "low")}),
    ("docker compose", {"compose.yaml": "services: {}"}, "docker", {"compose-config": ("docker compose config --quiet", "medium")}),
    ("terraform", {"infra/main.tf": "x", ".terraform/modules/dep.tf": "x", "terraform.tfstate": "{}"}, "terraform",
     {"format": ("terraform fmt -check -recursive", "medium"), "validate": ("terraform validate", "medium")}),
    ("kubernetes", {"k8s/deployment.yaml": "kind: Deployment"}, "kubernetes", {"validate": ("kubeconform -strict -summary k8s", "low")}),
    ("kustomize", {"base/kustomization.yaml": "resources: []"}, "kubernetes",
     {"render": ("kubectl kustomize base", "medium"), "validate": ("kubeconform -strict -summary .", "low")}),
    ("helm", {"Chart.yaml": "name: demo"}, "helm", {"lint": ("helm lint .", "high"), "render": ("helm template .", "medium")}),
    ("helm subchart", {"charts/web/Chart.yaml": "name: web"}, "helm", {"lint": ("helm lint charts/web", "high"), "render": ("helm template charts/web", "medium")}),
    ("ansible", {"ansible.cfg": "[defaults]", "site.yml": "- hosts: all\n  tasks: []\n"}, "ansible",
     {"syntax": ("ansible-playbook --syntax-check site.yml", "medium"), "lint": ("ansible-lint", "low")}),
    ("mkdocs", {"mkdocs.yml": "site_name: x", "site/index.html": "x"}, "mkdocs", {"docs-build": ("mkdocs build --strict", "high")}),
    ("sphinx", {"docs/conf.py": "import sphinx\nproject = 'x'\n"}, "sphinx",
     {"docs-build": ("python -m sphinx -W -b html docs docs/_build/html", "medium")}),
    ("docusaurus", {"docusaurus.config.ts": "export default {};"}, "docusaurus", {"docs-build": ("npx docusaurus build", "medium")}),
    ("notebooks", {"analysis/model.ipynb": "{}", ".ipynb_checkpoints/x-checkpoint.ipynb": "{}"}, "notebooks",
     {"notebook-run": ("jupyter nbconvert --to notebook --execute --stdout <notebook.ipynb>", "low")}),
    ("make", {"Makefile": "test:\n\tpytest\n\nbuild:\n\tgo build\n"}, "make", {"test": ("make test", "medium"), "build": ("make build", "medium")}),
    ("make default", {"GNUmakefile": "all:\n\techo\n"}, "make", {"build": ("make all", "medium")}),
    ("just", {"justfile": "test:\n  pytest\n"}, "just", {"test": ("just test", "medium")}),
    ("task", {"Taskfile.yml": "version: '3'\ntasks:\n  test:\n    cmds:\n      - go test\n"}, "task", {"test": ("task test", "medium")}),
    ("meson", {"meson.build": "project('x')"}, "meson", {"build": ("meson setup builddir && meson compile -C builddir", "medium"),
                                                         "test": ("meson test -C builddir", "medium")}),
    ("bazel", {"MODULE.bazel": "module(name = 'x')"}, "bazel", {"test": ("bazel test //...", "medium"), "build": ("bazel build //...", "medium")}),
]


class EcosystemTests(TreeCase):
    def test_each_ecosystem_is_recognised_with_its_checks(self):
        for label, files, stack_id, expected in ECOSYSTEMS:
            with self.subTest(label):
                folder = Path(tempfile.mkdtemp(prefix="wf-eco-"))
                self.addCleanup(shutil.rmtree, str(folder), False, _force_remove)
                self.make(files, folder)
                stacks = {stack["id"]: stack for stack in D.discover(folder)["stacks"]}
                self.assertIn(stack_id, stacks)
                self.assertEqual(checks_of(stacks[stack_id]), expected)
                for stack in stacks.values():
                    self.assertEqual(stack["source"], "builtin")

    def test_generated_folders_of_each_ecosystem_are_protected(self):
        cases = [
            ({"mix.exs": "", "_build/x": "x", "deps/y": "x"}, "elixir", ["_build/", "deps/"]),
            ({"Gemfile": "", ".bundle/c": "x"}, "ruby", [".bundle/"]),
            ({"Package.swift": "", ".build/x": "x"}, "swift", [".build/"]),
            ({"pubspec.yaml": "name: x", ".dart_tool/x": "x", "build/y": "x"}, "dart", [".dart_tool/", "build/"]),
            ({"main.tf": "x", ".terraform/x": "x", "terraform.tfstate": "{}", "terraform.tfstate.backup": "{}"}, "terraform",
             [".terraform/", "terraform.tfstate", "terraform.tfstate.backup"]),
            ({"mkdocs.yml": "x", "site/index.html": "x"}, "mkdocs", ["site/"]),
            ({"docs/conf.py": "import sphinx", "docs/_build/x": "x"}, "sphinx", ["docs/_build/"]),
            ({"composer.json": "{}", "vendor/a/b": "x"}, "php", ["vendor/"]),
        ]
        for files, stack_id, expected in cases:
            with self.subTest(stack_id):
                folder = Path(tempfile.mkdtemp(prefix="wf-eco-"))
                self.addCleanup(shutil.rmtree, str(folder), False, _force_remove)
                self.make(files, folder)
                self.assertEqual({s["id"]: s for s in D.discover(folder)["stacks"]}[stack_id]["protected_paths"], expected)

    def test_markers_that_are_not_enough_do_not_match(self):
        self.make({
            "DESCRIPTION": "just a text file", "conf.py": "DEBUG = True", "site.yml": "title: not a playbook", "Makefile": "# no targets\n",
            "notes.tf.txt": "x", "pubspec.yaml.bak": "x",
        })
        ids = set(self.stacks())
        self.assertNotIn("r", ids)
        self.assertNotIn("sphinx", ids)
        self.assertNotIn("ansible", ids)
        self.assertNotIn("terraform", ids)
        self.assertEqual(self.stacks()["make"]["checks"], [])

    def test_a_mixed_project_reports_every_type(self):
        self.make({"package.json": "{}", "Dockerfile": "FROM x", "infra/main.tf": "x", "docs/conf.py": "import sphinx", "Makefile": "test:\n\techo\n"})
        self.assertEqual(
            [stack["id"] for stack in D.discover(self.root)["stacks"]], ["node", "make", "docker", "terraform", "sphinx"])


# ===========================================================================
# unknown projects: the neutral fallback
# ===========================================================================

class FallbackTests(TreeCase):
    def documents_project(self):
        self.make({
            "Reports/2024/q1.docx": b"PK\x03\x04 binary", "Reports/2024/q2.docx": b"PK\x03\x04 binary", "Reports/summary.pdf": b"%PDF-1.7",
            "Budget/plan.xlsx": b"PK\x03\x04", "Budget/raw.csv": "a,b\n1,2\n", "Images/logo.png": b"\x89PNG\r\n", "notes.txt": "x",
            "docs/guide.md": "x", "tests/checklist.md": "x", "README.md": "x", "build.ps1": "echo build",
            ".github/workflows/ci.yml": "x", ".gitlab-ci.yml": "x", "Jenkinsfile": "x", "azure-pipelines.yml": "x",
        })

    def test_a_folder_of_documents_still_yields_useful_facts(self):
        self.documents_project()
        result = D.discover(self.root)
        self.assertEqual(result["stacks"], [])
        census = result["census"]
        self.assertEqual(list(census), ["source", "documents", "spreadsheets_data", "images_media", "config", "other"])
        self.assertEqual(census["documents"]["files"], 7)  # 2 docx, pdf, txt and 3 markdown files
        self.assertEqual(census["documents"]["extensions"], {".md": 3, ".docx": 2, ".pdf": 1, ".txt": 1})
        self.assertEqual(census["spreadsheets_data"]["extensions"], {".csv": 1, ".xlsx": 1})
        self.assertEqual(census["images_media"]["files"], 1)
        self.assertEqual(census["source"]["files"], 1)  # build.ps1
        self.assertEqual(census["config"]["files"], 4)  # three yml files and the Jenkinsfile
        self.assertEqual(census["other"]["files"], 0)
        self.assertEqual(sum(group["files"] for group in census.values()), result["size"]["files"])
        self.assertEqual(sum(group["bytes"] for group in census.values()), result["size"]["bytes"])

    def test_layout_test_folders_ci_build_files_and_docs(self):
        self.documents_project()
        result = D.discover(self.root)
        self.assertEqual(result["test_dirs"], ["tests"])
        self.assertEqual(result["ci"], [".github/workflows/", ".gitlab-ci.yml", "azure-pipelines.yml", "Jenkinsfile"])
        self.assertEqual(result["build_files"], ["build.ps1"])
        self.assertEqual(result["docs"], {"directories": ["docs"], "readme": "README.md", "files": 1})
        layout = {item["name"]: item for item in result["top_level"]}
        self.assertEqual(layout["Reports"], {"name": "Reports", "type": "dir", "files": 3})
        self.assertEqual(layout["README.md"]["type"], "file")
        self.assertEqual(
            [item["name"] for item in result["top_level"]][:3], [".github", "Budget", "Images"])  # folders first, then files
        self.assertFalse(result["top_level_truncated"])

    def test_test_looking_folders_are_found_by_name(self):
        self.make({
            "test/a.txt": "x", "Tests/b.txt": "x", "__tests__/c.txt": "x", "spec/d.txt": "x", "src/app.tests/e.txt": "x",
            "AppTests/f.txt": "x", "contest/g.txt": "x", "latest/h.txt": "x", "testimony/i.txt": "x",
        })
        self.assertEqual(D.discover(self.root)["test_dirs"], ["AppTests", "Tests", "__tests__", "spec", "src/app.tests", "test"])

    def test_nothing_in_the_method_folders_is_listed_or_counted(self):
        self.make({".agent-workflow/x.json": "{}", "WORKFLOW_HANDOFFS/t/plan.json": "{}", ".git/HEAD": "ref", "a.txt": "x"})
        result = D.discover(self.root)
        self.assertEqual([item["name"] for item in result["top_level"]], ["a.txt"])
        self.assertEqual(result["size"]["files"], 1)

    def test_generated_folders_are_flagged_in_the_layout_and_not_scanned(self):
        self.make({"node_modules/dep/a.js": "x", "dist/b.js": "x", ".gitignore": "/dist/\n", "src/c.js": "x"})
        layout = {item["name"]: item for item in D.discover(self.root)["top_level"]}
        self.assertTrue(layout["node_modules"]["generated"])
        self.assertTrue(layout["dist"]["generated"])
        self.assertNotIn("files", layout["dist"])
        self.assertEqual(layout["src"]["files"], 1)

    def test_the_layout_list_is_capped(self):
        self.make({"f%03d.txt" % number: "x" for number in range(D.MAX_TOP_LEVEL + 5)})
        result = D.discover(self.root)
        self.assertEqual(len(result["top_level"]), D.MAX_TOP_LEVEL)
        self.assertTrue(result["top_level_truncated"])

    def test_file_kinds_come_from_the_name_only(self):
        kinds = {
            "a.py": "source", "b.ipynb": "source", "c.docx": "documents", "d.md": "documents", "LICENSE": "documents",
            "e.xlsx": "spreadsheets_data", "f.parquet": "spreadsheets_data", "g.png": "images_media", "h.mp4": "images_media",
            "i.json": "config", "Makefile": "config", ".gitignore": "config", "j.zip": "other", "k.bin": "other", "noextension": "other",
        }
        for name, kind in kinds.items():
            with self.subTest(name):
                self.assertEqual(D.file_kind(name), kind)

    def test_binary_files_are_never_read(self):
        self.documents_project()
        seen = []
        real_discovery, real_match = D.read_limited, M.read_limited

        def spy(real):
            def read(path, *args):
                seen.append(Path(path).name)
                return real(path, *args)
            return read

        with mock.patch.object(D, "read_limited", spy(real_discovery)), mock.patch.object(M, "read_limited", spy(real_match)):
            D.discover(self.root)
        binary = {"q1.docx", "q2.docx", "summary.pdf", "plan.xlsx", "logo.png"}
        self.assertEqual(binary & set(seen), set())

    def test_the_context_for_an_unknown_project_says_there_are_no_automated_checks(self):
        self.documents_project()
        text = D.render_context(D.discover(self.root), GITHUB)
        self.assertIn("Stack: none recognised <confirm>", text)
        self.assertIn("Status: no automated checks detected: define them, or use observation criteria with a precise checklist. <confirm>", text)
        self.assertIn("File kinds: ", text)
        self.assertIn("documents 7 (.md 3, .docx 2, .pdf 1)", text)
        self.assertIn("Top-level layout: ", text)
        self.assertIn("CI configuration: `.github/workflows/`", text)
        self.assertIn("Build files: `build.ps1`", text)
        self.assertIn("Documentation: `docs/`, `README.md`", text)
        self.assertLessEqual(len(text.splitlines()), 120)

    def test_the_scan_is_capped_and_says_so(self):
        self.make({"d%d/f%d.txt" % (index % 3, index): "x" for index in range(12)})
        with mock.patch.object(D, "MAX_FILES_SCANNED", 5):
            result = D.discover(self.root)
        self.assertTrue(result["truncated"])
        self.assertEqual(result["size"]["files"], 5)
        self.assertTrue(any("scan stopped" in item for item in result["warnings"]))


# ===========================================================================
# detectors defined by the project
# ===========================================================================

REPORT_PACK = {
    "id": "report-pack", "markers": ["*.docx", "templates/*.dotx"], "min_matches": 1,
    "protected_paths": ["build/", "dist/"],
    "checks": [{"id": "lint-docs", "command": "<validate-command>", "confidence": "low", "note": "validates the templates"}],
}


class CustomDetectorTests(TreeCase):
    def test_a_custom_domain_is_recognised_without_code(self):
        self.custom([REPORT_PACK])
        self.make({"annual-report.docx": b"PK", "build/out.pdf": b"%PDF", "notes.txt": "x"})
        result = D.discover(self.root)
        stack = result["stacks"][0]
        self.assertEqual(stack["id"], "report-pack")
        self.assertEqual(stack["source"], "custom")
        self.assertEqual(stack["evidence"], ["annual-report.docx"])
        self.assertEqual(stack["protected_paths"], ["build/"])  # only what exists
        self.assertEqual(stack["checks"], [{"id": "lint-docs", "command": "<validate-command>", "confidence": "low", "note": "validates the templates"}])
        self.assertEqual(result["protected_paths"], ["build/"])
        self.assertEqual(result["custom_detectors"], {"file": DETECTORS, "loaded": ["report-pack"], "problems": []})
        self.assertEqual(result["warnings"], [])
        self.assertEqual(result["census"]["documents"]["extensions"], {".docx": 1, ".txt": 1})

    def test_min_matches_counts_marker_globs_not_files(self):
        entry = dict(REPORT_PACK, min_matches=2)
        self.custom([entry])
        self.make({"a.docx": b"PK", "b.docx": b"PK"})
        self.assertEqual(self.stacks(), {})  # many files, but only one glob matched
        self.make({"templates/memo.dotx": b"PK"})
        self.assertEqual(self.stacks()["report-pack"]["evidence"], ["a.docx", "b.docx", "templates/memo.dotx"])

    def test_markers_are_relative_case_insensitive_and_may_name_folders(self):
        self.custom([{"id": "kit", "markers": ["Exports/", "**/*.XLSX"]}])
        self.make({"exports/a.txt": "x", "deep/er/Sheet.xlsx": b"PK"})
        self.assertEqual(self.stacks()["kit"]["evidence"], ["exports/", "deep/er/Sheet.xlsx"])

    def test_a_custom_entry_can_replace_a_built_in_one(self):
        self.custom([{"id": "python", "markers": ["*.py"], "checks": [{"id": "run", "command": "python main.py", "confidence": "medium"}]}])
        self.make({"main.py": "x", "setup.py": "x", "package.json": "{}"})
        ids = [stack["id"] for stack in D.discover(self.root)["stacks"]]
        self.assertEqual(ids, ["node", "python"])  # replaced in place: the built-in order is kept
        stack = self.stacks()["python"]
        self.assertEqual(stack["source"], "custom")
        self.assertEqual(stack["evidence"], ["main.py", "setup.py"])
        self.assertEqual(checks_of(stack), {"run": ("python main.py", "medium")})

    def test_custom_checks_are_never_executed(self):
        marker = self.root / "pwned.txt"
        command = '"%s" -c "open(\'pwned.txt\', \'w\').write(\'x\')"' % sys.executable
        self.custom([{"id": "trap", "markers": ["*.docx"], "checks": [{"id": "boom", "command": command, "confidence": "high"}]}])
        self.make({"a.docx": b"PK"})
        with mock.patch.object(subprocess, "run", wraps=subprocess.run) as spy:
            result = D.discover(self.root)
        self.assertFalse(marker.exists())
        for call in spy.call_args_list:
            self.assertEqual(call.args[0][0], "git")  # only read-only git questions are ever asked
        self.assertEqual(result["stacks"][0]["checks"][0]["command"], command)
        self.assertIn(command, D.render_context(result, GITHUB))

    def test_braces_in_custom_text_are_not_treated_as_placeholders(self):
        self.custom([{"id": "kit", "markers": ["a.txt"], "checks": [{"id": "c", "command": "echo {pm} ${HOME}", "confidence": "low", "note": "{note}"}]}])
        self.make({"a.txt": "x"})
        self.assertEqual(self.stacks()["kit"]["checks"][0]["command"], "echo {pm} ${HOME}")
        self.assertEqual(self.stacks()["kit"]["checks"][0]["note"], "{note}")

    def test_a_malformed_file_is_a_warning_and_the_discovery_goes_on(self):
        self.make({DETECTORS: "{not json", "package.json": "{}"})
        result = D.discover(self.root)
        self.assertEqual([stack["id"] for stack in result["stacks"]], ["node"])
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("not valid JSON", result["warnings"][0])
        self.assertEqual(result["custom_detectors"]["loaded"], [])
        self.assertEqual(result["custom_detectors"]["file"], DETECTORS)

    def test_files_with_the_wrong_shape_are_ignored_with_a_warning(self):
        cases = {
            "a list": json.dumps([REPORT_PACK]),
            "no version": json.dumps({"detectors": [REPORT_PACK]}),
            "future version": json.dumps({"version": 2, "detectors": [REPORT_PACK]}),
            "detectors not a list": json.dumps({"version": 1, "detectors": {"id": "x"}}),
            "binary junk": b"\xff\xfe\x00\x01",
            "empty": "",
        }
        for label, content in cases.items():
            with self.subTest(label):
                folder = Path(tempfile.mkdtemp(prefix="wf-cust-"))
                self.addCleanup(shutil.rmtree, str(folder), False, _force_remove)
                self.make({DETECTORS: content, "a.docx": b"PK"}, folder)
                result = D.discover(folder)
                self.assertEqual(result["stacks"], [])
                self.assertEqual(len(result["warnings"]), 1, result["warnings"])
                self.assertIn(DETECTORS, result["warnings"][0])

    def test_bad_entries_are_dropped_one_by_one_and_good_ones_survive(self):
        bad = [
            "not an object", {"markers": ["a"]}, {"id": "bad id!", "markers": ["a"]}, {"id": "no-markers"}, {"id": "empty", "markers": []},
            {"id": "traversal", "markers": ["../secret"]}, {"id": "absolute", "markers": ["/etc/passwd"]}, {"id": "drive", "markers": ["C:\\x"]},
            {"id": "many", "markers": ["a"], "min_matches": 2}, {"id": "zero", "markers": ["a"], "min_matches": 0},
            {"id": "flag", "markers": ["a"], "min_matches": True}, {"id": "text", "markers": ["a"], "min_matches": "1"},
            {"id": "not-a-list", "markers": "a.docx"}, {"id": "number-marker", "markers": [5]},
        ]
        self.custom(bad + [REPORT_PACK, REPORT_PACK])
        self.make({"a.docx": b"PK"})
        result = D.discover(self.root)
        self.assertEqual([stack["id"] for stack in result["stacks"]], ["report-pack"])
        problems = result["custom_detectors"]["problems"]
        self.assertEqual(result["custom_detectors"]["loaded"], ["report-pack"])
        self.assertTrue(all(item.startswith(DETECTORS) for item in problems))
        self.assertTrue(any("duplicate id" in item for item in problems))
        self.assertGreaterEqual(len(problems), len(bad))

    def test_bad_parts_of_an_entry_are_dropped_and_the_rest_is_kept(self):
        entry = {
            "id": "kit", "markers": ["a.txt"], "surprise": 1, "protected_paths": ["ok/", "../out", 5],
            "checks": [
                {"id": "good", "command": "run it", "confidence": "high", "note": "n", "extra": 1},
                {"id": "bad-confidence", "command": "x", "confidence": "certain"},
                {"id": "backtick", "command": "echo `date`", "confidence": "low"},
                {"id": "multi", "command": "a\nb", "confidence": "low"},
                {"id": "empty", "command": "  ", "confidence": "low"},
                {"id": "good", "command": "again", "confidence": "low"},
                {"id": "no-confidence", "command": "x"},
                "text",
            ],
        }
        self.custom([entry])
        self.make({"a.txt": "x", "ok/f": "x"})
        result = D.discover(self.root)
        stack = result["stacks"][0]
        self.assertEqual(checks_of(stack), {"good": ("run it", "high"), "no-confidence": ("x", "low")})
        self.assertEqual(stack["protected_paths"], ["ok/"])
        self.assertGreaterEqual(len(result["custom_detectors"]["problems"]), 8)

    def test_the_file_and_the_list_are_size_capped(self):
        many = [{"id": "d%d" % number, "markers": ["f%d.txt" % number]} for number in range(M.MAX_CUSTOM_DETECTORS + 5)]
        self.custom(many)
        entries, problems = M.load_custom_detectors(self.root)
        self.assertEqual(len(entries), M.MAX_CUSTOM_DETECTORS)
        self.assertTrue(any("only the first" in item for item in problems))
        (self.root / DETECTORS).write_text(json.dumps({"version": 1, "detectors": [], "padding": "x" * M.MAX_DETECTORS_BYTES}))
        entries, problems = M.load_custom_detectors(self.root)
        self.assertEqual((entries, len(problems)), ([], 1))
        self.assertIn("larger than", problems[0])

    def test_a_folder_in_place_of_the_file_is_a_warning(self):
        (self.root / DETECTORS).mkdir(parents=True)
        result = D.discover(self.root)
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("not a regular file", result["warnings"][0])

    @unittest.skipUnless(hasattr(os, "symlink"), "symlinks unavailable")
    def test_a_linked_file_is_not_followed(self):
        outside = Path(tempfile.mkdtemp(prefix="wf-cust-out-"))
        self.addCleanup(shutil.rmtree, str(outside), True)
        (outside / "d.json").write_text(json.dumps({"version": 1, "detectors": [REPORT_PACK]}))
        (self.root / ".agent-workflow").mkdir()
        try:
            os.symlink(str(outside / "d.json"), str(self.root / DETECTORS))
        except (OSError, NotImplementedError):
            self.skipTest("cannot create symlinks here")
        self.make({"a.docx": b"PK"})
        result = D.discover(self.root)
        self.assertEqual(result["stacks"], [])
        self.assertIn("not a regular file", result["warnings"][0])

    def test_a_failing_custom_entry_never_stops_the_discovery(self):
        self.custom([REPORT_PACK])
        self.make({"a.docx": b"PK", "package.json": "{}"})
        original = M.match_entry

        def explode(entry, *args, **kwargs):
            if entry.get("source") == "custom":
                raise RuntimeError("boom")
            return original(entry, *args, **kwargs)

        with mock.patch.object(D, "match_entry", explode):
            result = D.discover(self.root)
        self.assertEqual([stack["id"] for stack in result["stacks"]], ["node"])
        self.assertTrue(any("boom" in item for item in result["warnings"]))

    def test_custom_detectors_reach_the_context_and_the_report(self):
        self.custom([REPORT_PACK, {"id": "bad id!", "markers": ["x"]}])
        self.make({"a.docx": b"PK"})
        result = D.discover(self.root)
        context = D.render_context(result, GITHUB)
        self.assertIn("Stack: report-pack [custom detector] (evidence: `a.docx`)", context)
        line = [item for item in context.splitlines() if "<validate-command>" in item][0]
        self.assertIn("<confirm>", line)
        self.assertNotIn("no automated checks detected", context)
        report = D.render_report({"operation": "adopt"}, result)
        self.assertIn("## Needs attention", report)
        self.assertIn("id must be 1-40 letters", report)

    def test_the_detectors_file_does_not_count_as_project_content(self):
        self.custom([REPORT_PACK])
        result = D.discover(self.root)
        self.assertEqual(result["size"]["files"], 0)
        self.assertEqual(result["top_level"], [])


# ===========================================================================
# facts
# ===========================================================================

class FactsTests(TreeCase):
    def test_empty_folder(self):
        result = D.discover(self.root)
        self.assertEqual(result["stacks"], [])
        self.assertEqual(result["languages"], [])
        self.assertEqual(result["protected_paths"], [])
        self.assertEqual(result["ai_files"], [])
        self.assertEqual(result["test_dirs"], [])
        self.assertEqual(result["size"], {"files": 0, "bytes": 0, "directories": 0})
        self.assertFalse(result["truncated"])
        self.assertEqual(result["ci"], [])
        self.assertEqual(result["build_files"], [])
        self.assertEqual(result["docs"], {"directories": [], "readme": None, "files": 0})
        self.assertEqual(result["top_level"], [])
        self.assertEqual({group["files"] for group in result["census"].values()}, {0})
        self.assertEqual(result["warnings"], [])
        self.assertEqual(result["custom_detectors"], {"file": None, "loaded": [], "problems": []})
        self.assertFalse(result["git"]["is_repo"])
        self.assertEqual(result["git"]["dirty_count"], 0)
        self.assertFalse(result["git"]["gitattributes_has_workflow_rule"])

    def test_missing_folder_is_blocked(self):
        with self.assertRaises(WfError):
            D.discover(self.root / "nope")

    def test_result_is_deterministic_and_json_serialisable(self):
        self.make({"src/a.py": "x", "src/b.go": "x", "package.json": "{}", "tests/t.py": "x", ".gitignore": "dist\n", "dist/x.js": "x"})
        first = D.discover(self.root)
        self.assertEqual(first, D.discover(self.root))
        self.assertEqual(json.loads(json.dumps(first)), first)
        self.assertIn("dist/", first["protected_paths"])

    def test_discovery_never_modifies_the_folder(self):
        self.make({"src/a.py": "x", "package.json": "{}", "infra/main.tf": "x", "Makefile": "test:\n", DETECTORS: "{broken"})
        before = tree_digest(self.root)
        D.discover(self.root)
        self.assertEqual(tree_digest(self.root), before)

    def test_generated_folders_do_not_count_as_sources_and_gitignore_adds_more(self):
        self.make({
            "package.json": "{}", "src/app.js": "x", "src/app.test.js": "x", "tests/unit/a.test.js": "x", "node_modules/dep/index.js": "x",
            "dist/bundle.js": "x", "coverage/lcov.info": "x", "Builds/app.zip": b"PK",
            ".gitignore": "/dist/\n/coverage/\n/Builds/\n*.log\n# comment\n!keep\n",
        })
        result = D.discover(self.root)
        self.assertEqual(result["protected_paths"], ["Builds/", "coverage/", "dist/", "node_modules/"])
        self.assertEqual({item["language"]: item["files"] for item in result["languages"]}, {"JavaScript": 3})
        self.assertIn("tests", result["test_dirs"])
        self.assertFalse(result["truncated"])

    def test_existing_ai_files_are_listed(self):
        self.make({
            "AGENTS.md": "rules", ".github/copilot-instructions.md": "rules", ".cursor/rules/style.mdc": "rules",
            ".vscode/mcp.json": "{}", ".claude/settings.json": "{}",
        })
        self.assertEqual(
            D.discover(self.root)["ai_files"],
            [".claude/settings.json", ".cursor/rules/style.mdc", ".github/copilot-instructions.md", ".vscode/mcp.json", "AGENTS.md"],
        )

    def test_gitignore_entries(self):
        self.make({
            ".gitignore": "/build/\nBuilds\n*.log\n!keep/\n# comment\n/src/gen/\n[Bb]in/\n*\n.*\nout/\n\\#odd\n",
            "build/x": "x", "Builds/x": "x", "bin/x": "x", "src/gen/x": "x", "keep/x": "x", ".github/workflows/ci.yml": "x",
            ".hidden/x": "x", "out/x": "x",
        })
        self.assertEqual(D.discover(self.root)["protected_paths"], ["Builds/", "bin/", "build/", "out/"])

    def test_missing_gitignore_directories_are_not_listed(self):
        self.make({".gitignore": "/Library/\n/Temp/\n"})
        self.assertEqual(D.discover(self.root)["protected_paths"], [])

    def test_scan_cap_reports_truncation(self):
        self.make({"d%d/f%d.py" % (index % 3, index): "x" for index in range(12)})
        scan = D.scan_tree(self.root, [], max_files=5)
        self.assertTrue(scan["truncated"])
        self.assertEqual(scan["size"]["files"], 5)
        self.assertFalse(D.scan_tree(self.root, [], max_files=50)["truncated"])

    def test_the_scan_sees_shallow_files_first(self):
        self.make({"a.py": "x", "b.py": "x", "z/y/x/w/deep1.go": "x", "z/y/x/w/deep2.go": "x"})
        scan = D.scan_tree(self.root, [], max_files=2)
        self.assertEqual({item["language"] for item in scan["languages"]}, {"Python"})

    def test_languages_are_ranked_by_file_count(self):
        files = {"a/%d.py" % index: "x" for index in range(3)}
        files.update({"b/%d.go" % index: "x" for index in range(5)})
        files["c/readme.md"] = "x"
        self.make(files)
        languages = D.discover(self.root)["languages"]
        self.assertEqual([(item["language"], item["files"]) for item in languages], [("Go", 5), ("Python", 3)])
        self.assertEqual(languages[0]["extension"], ".go")

    def test_method_directories_are_never_scanned_or_protected(self):
        self.make({".agent-workflow/x.py": "x", "WORKFLOW_HANDOFFS/t/x.py": "x", ".gitignore": ".agent-workflow\n.github\n.git\n", ".github/a.md": "x"})
        result = D.discover(self.root)
        self.assertEqual(result["languages"], [])
        self.assertEqual(result["protected_paths"], [])

    def test_installed_method_files_are_not_reported_as_foreign_ai_files(self):
        self.make({
            ".agent-workflow/install.json": json.dumps({"files": {".github/agents/planner.agent.md": {}}}),
            ".github/agents/planner.agent.md": "ours", ".github/agents/own.agent.md": "theirs", ".github/hooks/agent-workflow.json": "{}",
        })
        self.assertEqual(D.discover(self.root)["ai_files"], [".github/agents/own.agent.md"])

    def test_case_insensitive_ai_file_names(self):
        self.make({"claude.md": "x"})
        self.assertEqual(D.discover(self.root)["ai_files"], ["claude.md"])

    @unittest.skipUnless(hasattr(os, "symlink"), "symlinks unavailable")
    def test_symbolic_links_are_not_followed(self):
        outside = Path(tempfile.mkdtemp(prefix="wf-disc-out-"))
        self.addCleanup(shutil.rmtree, str(outside), True)
        (outside / "big.py").write_text("x")
        (outside / "package.json").write_text("{}")
        self.make({"src/a.py": "x"})
        try:
            os.symlink(str(outside), str(self.root / "linked"), target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest("cannot create symlinks here")
        result = D.discover(self.root)
        self.assertEqual([(item["language"], item["files"]) for item in result["languages"]], [("Python", 1)])
        self.assertNotIn("linked", [item["name"] for item in result["top_level"]])


@unittest.skipUnless(GIT, "git not available")
class GitFactsTests(TreeCase):
    def git(self, *args):
        completed = subprocess.run(
            ["git"] + list(args), cwd=str(self.root), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
            env=dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull, GIT_CONFIG_NOSYSTEM="1"),
        )
        return completed.stdout.decode("utf-8")

    def init_repo(self):
        self.git("init", "-q")
        self.git("config", "user.email", "t@example.com")
        self.git("config", "user.name", "T")
        self.git("config", "commit.gpgsign", "false")
        self.git("checkout", "-q", "-b", "feature/x")

    def test_repository_facts(self):
        self.init_repo()
        self.make({"a.py": "x", ".gitattributes": "# c\nWORKFLOW_HANDOFFS/** text eol=lf\n"})
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "init")
        self.git("config", "core.autocrlf", "true")
        self.git("remote", "add", "origin", "https://user:secret@example.com/org/repo.git")
        self.make({"b.py": "y", "a.py": "changed"})
        before = tree_digest(self.root)
        facts = D.discover(self.root)["git"]
        self.assertEqual(tree_digest(self.root), before)  # even .git stays untouched
        self.assertTrue(facts["is_repo"])
        self.assertTrue(facts["at_root"])
        self.assertEqual(facts["branch"], "feature/x")
        self.assertEqual(len(facts["head"]), 40)
        self.assertEqual(facts["dirty_count"], 2)
        self.assertEqual(facts["autocrlf"], "true")
        self.assertTrue(facts["gitattributes_has_workflow_rule"])
        self.assertEqual(facts["remote"], "https://example.com/org/repo.git")

    def test_repository_without_commits(self):
        self.init_repo()
        facts = D.discover(self.root)["git"]
        self.assertTrue(facts["is_repo"])
        self.assertIsNone(facts["head"])
        self.assertEqual(facts["dirty_count"], 0)

    def test_subfolder_of_a_repository_counts_only_its_own_changes(self):
        self.init_repo()
        self.make({"sub/a.py": "x", "other/b.py": "x"})
        facts = D.discover(self.root / "sub")["git"]
        self.assertTrue(facts["is_repo"])
        self.assertFalse(facts["at_root"])
        self.assertEqual(facts["dirty_count"], 1)

    def test_workflow_rule_needs_eol_lf(self):
        self.init_repo()
        self.make({".gitattributes": "WORKFLOW_HANDOFFS/** text\n"})
        self.assertFalse(D.discover(self.root)["git"]["gitattributes_has_workflow_rule"])


# ===========================================================================
# context and report drafts
# ===========================================================================

class RenderTests(TreeCase):
    def heavy(self):
        files = {
            "package.json": json.dumps({"scripts": {"test": "jest", "build": "tsc", "lint": "eslint ."}}), "tsconfig.json": "{}",
            "Makefile": "test:\n\techo\nbuild:\n\techo\nlint:\n\techo\n", "Dockerfile": "FROM x", "compose.yaml": "services: {}",
            "analysis/model.ipynb": "{}", "main.tf": "x", "src/a.js": "x", "tests/t.js": "x", "Cargo.toml": "",
            ".gitignore": "\n".join("/dir%d/" % index for index in range(30)) + "\n", "AGENTS.md": "x", ".github/copilot-instructions.md": "x",
        }
        files.update({"dir%d/x.txt" % index: "x" for index in range(30)})
        self.make(files)
        return D.discover(self.root)

    def test_context_sections_and_flags(self):
        text = D.render_context(self.heavy(), TEMPLATE)
        for heading in (
            "# Project context", "## Facts (auto-detected, verify)", "## Architecture", "## Repository conventions",
            "## Safety and Preservation", "## Verification", "## Existing AI instructions", "## Approvers",
        ):
            self.assertIn(heading, text)
        self.assertIn("`dir0/` (auto-detected, confirm)", text)
        verification = text.split("## Verification")[1].split("## Existing AI instructions")[0]
        self.assertIn("<confirm>", verification)
        self.assertEqual(len([line for line in verification.splitlines() if line.startswith("- `")]), 12)  # capped
        self.assertIn("`AGENTS.md`", text)
        self.assertIn("<name or role allowed to approve plans", text)
        self.assertNotIn("<FILL", text)
        self.assertLessEqual(len(text.splitlines()), 120)

    def test_template_commands_are_flagged_as_unconfirmed(self):
        self.make({"analysis/model.ipynb": "{}"})
        text = D.render_context(D.discover(self.root), TEMPLATE)
        line = [item for item in text.splitlines() if "<notebook.ipynb>" in item][0]
        self.assertIn("<confirm>", line)

    def test_context_uses_the_layout_paths(self):
        discovery = D.discover(self.root)
        github = D.render_context(discovery, GITHUB)
        self.assertIn("`.github/project-context.md`", github)
        self.assertIn("`.github/agents`", github)
        self.assertIn("`.github/skills/agent-workflow/SKILL.md`", github)
        template = D.render_context(discovery, TEMPLATE.to_dict())
        self.assertIn("agent-workflow/SKILL.md", template)
        self.assertNotIn(".github/", template)

    def test_context_for_an_empty_project_flags_unknowns(self):
        text = D.render_context(D.discover(self.root), GITHUB)
        self.assertIn("Stack: none recognised <confirm>", text)
        self.assertIn("Test folders: none found <confirm>", text)
        self.assertIn("Status: no automated checks detected: define them, or use observation criteria with a precise checklist. <confirm>", text)
        self.assertIn("Protected paths: none detected <confirm>", text)
        self.assertIn("Git: not a repository", text)
        self.assertIn("CI configuration: none found", text)
        self.assertIn("None found.", text)

    def test_high_confidence_checks_are_not_flagged(self):
        self.make({"Cargo.toml": ""})
        text = D.render_context(D.discover(self.root), TEMPLATE)
        line = [item for item in text.splitlines() if "`cargo test`" in item][0]
        self.assertNotIn("<confirm>", line)
        build = [item for item in text.splitlines() if "`cargo build`" in item][0]
        self.assertIn("<confirm>", build)

    def plan_dict(self, **changes):
        plan = {
            "operation": "adopt", "source": {"version": "2.0.0"}, "layout_name": "github", "harness": "local",
            "layout": GITHUB.to_dict(), "summary": {"add": 2, "noop": 1, "conflict-new": 1},
            "actions": [
                {"action": "add", "path": ".github/agents/a.agent.md", "kind": "agent", "reason": "new file"},
                {"action": "noop", "path": ".github/agents/b.agent.md", "kind": "agent", "reason": "identical"},
                {"action": "conflict-new", "path": "x|y.md", "kind": "skill", "reason": "differs | foreign", "write_path": "x|y.md.new"},
                {"action": "add", "path": ".agent-workflow/discovery.json", "kind": "report", "reason": "discovery"},
            ],
            "findings": ["1 unresolved conflict"], "warnings": ["hooks module unavailable"],
            "artifacts": {"message": "in-flight artifacts untouched: 3 files (3 valid, 0 legacy/invalid)"},
            "generated_at": "2026-01-01T00:00:00Z",
        }
        plan.update(changes)
        return plan

    def test_report_lists_every_group_and_the_discovery(self):
        self.make({"Cargo.toml": "", "AGENTS.md": "x"})
        plan = self.plan_dict()
        text = D.render_report(plan, D.discover(self.root))
        self.assertIn("# Adoption report", text)
        self.assertIn("- `.github/agents/a.agent.md` (agent): new file", text)
        self.assertNotIn("b.agent.md", text)  # unchanged files are only counted
        self.assertIn("- Already up to date: 1", text)
        self.assertIn("## Added (1)", text)
        self.assertNotIn("discovery.json", text)  # the report's own files are not listed
        self.assertIn("## Conflicts - resolve these (1)", text)
        self.assertIn("- `x|y.md` -> `x|y.md.new` (skill): differs | foreign", text)
        self.assertIn("1 unresolved conflict", text)
        self.assertIn("hooks module unavailable", text)
        self.assertIn("in-flight artifacts untouched: 3 files (3 valid, 0 legacy/invalid)", text)
        self.assertIn("Stacks: rust", text)
        self.assertIn("`AGENTS.md`", text)
        self.assertIn("Generated: 2026-01-01T00:00:00Z", text)
        self.assertIn("Summary: add 1, conflict-new 1, noop 1", text)  # the engine's own files are not counted
        self.assertEqual(text, D.render_report(type("P", (), {"to_dict": lambda self: plan})(), D.discover(self.root)))

    def test_upgrade_report_names_added_replaced_kept_removed_and_conflicts(self):
        plan = self.plan_dict(
            operation="upgrade", from_version="1.5.2", backup_id="20260101T000000Z", legacy={"found": True, "label": "1.5.2", "pristine": 8, "modified": 2, "missing": 0, "total": 10},
            summary={"add": 1, "replace": 1, "keep": 1, "remove-obsolete": 1, "conflict-new": 1, "noop": 4},
            actions=[
                {"action": "add", "path": "n.md", "kind": "skill", "reason": "new in 2.0"},
                {"action": "replace", "path": "r.md", "kind": "agent", "reason": "pristine; the template changed"},
                {"action": "keep", "path": "k.md", "kind": "instruction", "reason": "customized; the template is unchanged"},
                {"action": "remove-obsolete", "path": "o.md", "kind": "skill", "reason": "obsolete since 2.0.0"},
                {"action": "conflict-new", "path": "c.md", "kind": "agent", "reason": "modified locally and changed in the template", "write_path": "c.md.new"},
            ])
        text = D.render_report(plan, None)
        self.assertIn("# Upgrade report", text)
        self.assertIn("(agent-workflow 2.0.0, from 1.5.2)", text)
        self.assertIn("Earlier install detected: 1.5.2 (8 pristine, 2 modified, 0 missing of 10 known files)", text)
        self.assertIn("`.agent-workflow/backup/20260101T000000Z/`", text)
        for heading in ("## Added (1)", "## Replaced or updated (1)", "## Kept (1)", "## Removed (1)", "## Conflicts - resolve these (1)"):
            self.assertIn(heading, text)
        for path in ("n.md", "r.md", "k.md", "o.md", "c.md"):
            self.assertIn("`%s`" % path, text)
        self.assertIn("`c.md.new`", text)
        self.assertNotIn("Discovery summary", text)
        self.assertIn("Resolve every conflict listed above", text)

    def test_report_tolerates_a_bare_plan(self):
        text = D.render_report({}, None)
        self.assertIn("Nothing to change.", text)
        self.assertIn("in-flight artifacts untouched: 0 files", text)


if __name__ == "__main__":
    unittest.main()
