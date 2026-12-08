"""Built-in detector registry: one table row per project type (standard library only, Python >= 3.9).

Every row is plain data in the shape documented in ``inst_match``; adding an ecosystem means adding a row, no
code. The suggestions are never executed: they are labelled with a confidence and flagged ``<confirm>`` in the
draft project context unless they are high. A command with ``<angle brackets>`` is a template to complete.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

Entry = Dict[str, Any]


# --------------------------------------------------------------------------- constructors (they only build dicts)

def _x(*patterns: str) -> Dict[str, Any]:
    return {"exists": list(patterns)}


def _count(patterns: List[str], equals: int) -> Dict[str, Any]:
    return {"count": {"paths": list(patterns), "equals": equals}}


def _text(files: Any, contains: Any = None, regex: Optional[str] = None) -> Dict[str, Any]:
    spec: Dict[str, Any] = {"files": files if isinstance(files, list) else [files]}
    if contains is not None:
        spec["contains"] = contains if isinstance(contains, list) else [contains]
    if regex is not None:
        spec["regex"] = regex
    return {"text": spec}


def _var(name: str, **options: str) -> Dict[str, Any]:
    return dict({"var": name}, **options)


def _all(*items: Dict[str, Any]) -> Dict[str, Any]:
    return {"all": list(items)}


def _any(*items: Dict[str, Any]) -> Dict[str, Any]:
    return {"any": list(items)}


def _not(item: Dict[str, Any]) -> Dict[str, Any]:
    return {"not": item}


def _json(file: str, path: str, limit: int = 80) -> Dict[str, Any]:
    return {"json": [file, path], "limit": limit}


def _check(check_id: str, command: str, confidence: str, note: str = "", when: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    check: Dict[str, Any] = {"id": check_id, "command": command, "confidence": confidence, "note": note}
    if when is not None:
        check["when"] = when
    return check


def _entry(entry_id: str, markers: List[str], label: str, checks: Optional[List[Dict[str, Any]]] = None, **fields: Any) -> Entry:
    entry: Entry = {"id": entry_id, "label": label, "markers": list(markers), "checks": list(checks or [])}
    entry.update(fields)
    return entry


# --------------------------------------------------------------------------- shared pieces

_GRADLE = ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"]
_SOLUTIONS = ["*.sln", "*/*.sln", "*/*/*.sln"]
_DOTNET_PROJECTS = [prefix + name for name in ("*.csproj", "*.fsproj", "*.vbproj") for prefix in ("", "*/", "*/*/")]
_DOTNET_TOP = ["*.sln", "*.csproj", "*.fsproj", "*.vbproj"]
_FLUTTER = _text("pubspec.yaml", regex=r"^\s*(flutter\s*:|sdk\s*:\s*flutter)")
_CMAKE_FILES = ["CMakeLists.txt", "tests/CMakeLists.txt", "test/CMakeLists.txt"]
_MAKEFILES = ["Makefile", "GNUmakefile", "makefile"]
_JUSTFILES = ["justfile", ".justfile"]
_TASKFILES = ["Taskfile.yml", "Taskfile.yaml"]
_COMPOSE = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"]
_PLAYBOOKS = ["site.yml", "site.yaml", "playbook.yml", "playbook.yaml", "playbooks/*.yml", "playbooks/*.yaml"]
_SPHINX_CONF = ["conf.py", "docs/conf.py", "doc/conf.py", "source/conf.py", "docs/source/conf.py"]
_KUSTOMIZATION = [prefix + name for name in ("kustomization.yaml", "kustomization.yml") for prefix in ("", "*/", "*/*/")]
_R_PACKAGE = _text("DESCRIPTION", regex=r"^Package\s*:")


def _recipe(files: List[str], name: str, pattern: str) -> Dict[str, Any]:
    return {"first": [[_text(files, regex=pattern), name]]}


# --------------------------------------------------------------------------- the table

BUILTIN_DETECTORS: List[Entry] = [
    _entry(
        "node", ["package.json"], "Node.js / TypeScript",
        evidence=["pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock", "package-lock.json", "tsconfig.json"],
        protected_paths=["node_modules/", ".next/", ".nuxt/", ".svelte-kit/", ".turbo/", ".angular/", "dist/", "coverage/"],
        vars={
            "pm": {"first": [
                [_x("pnpm-lock.yaml"), "pnpm"], [_x("yarn.lock"), "yarn"], [_x("bun.lockb", "bun.lock"), "bun"],
                [_x("package-lock.json"), "npm"],
            ], "default": "npm"},
            "run": {"first": [[_var("pm", equals="yarn"), "yarn "]], "default": "{pm} run "},
            "script_test": _json("package.json", "scripts.test"),
            "script_build": _json("package.json", "scripts.build"),
            "script_lint": _json("package.json", "scripts.lint"),
            "script_typecheck": _json("package.json", "scripts.typecheck"),
        },
        checks=[
            _check("test", "{pm} test", "low", "package.json still has the default placeholder test script",
                   when=_var("script_test", contains="no test specified")),
            _check("test", "{pm} test", "high", "scripts.test: {script_test}", when=_var("script_test")),
            _check("build", "{run}build", "high", "scripts.build: {script_build}", when=_var("script_build")),
            _check("lint", "{run}lint", "medium", "scripts.lint: {script_lint}", when=_var("script_lint")),
            _check("typecheck", "{run}typecheck", "medium", "scripts.typecheck: {script_typecheck}", when=_var("script_typecheck")),
            _check("typecheck", "npx tsc --noEmit", "medium", "tsconfig.json and the typescript dependency found",
                   when=_all(_x("tsconfig.json"), _text("package.json", contains='"typescript"'))),
        ],
    ),
    _entry(
        "python", ["pyproject.toml", "setup.py", "setup.cfg", "Pipfile", "pytest.ini", "tox.ini", "requirements*.txt"], "Python",
        protected_paths=[".venv/", "venv/", ".tox/", "__pycache__/", ".pytest_cache/", ".mypy_cache/", ".ruff_cache/", "*.egg-info/", ".eggs/", "htmlcov/"],
        vars={
            "pytest_config": {"labels": [
                [_x("pytest.ini"), "pytest.ini"],
                [_text("pyproject.toml", contains="[tool.pytest"), "pyproject.toml [tool.pytest]"],
                [_text("setup.cfg", contains="[tool:pytest]"), "setup.cfg [tool:pytest]"],
                [_text("tox.ini", regex=r"^\[pytest\]"), "tox.ini [pytest]"],
            ]},
            "pytest_declared": {"first": [[
                _text(["requirements*.txt", "pyproject.toml", "Pipfile", "tox.ini"], regex=r"(?<![\w-])pytest(?![\w-])"), "yes"]]},
        },
        checks=[
            _check("test", "python -m pytest", "high", "pytest configuration: {pytest_config}", when=_var("pytest_config")),
            _check("test", "python -m pytest", "high", "pytest is a declared dependency", when=_var("pytest_declared")),
            _check("test", "python -m unittest discover", "medium", "test files found; pytest-style tests need pytest instead",
                   when=_x("tests/test_*.py", "tests/*_test.py", "test/test_*.py", "test/*_test.py")),
        ],
    ),
    _entry(
        "dotnet", _SOLUTIONS + _DOTNET_PROJECTS, ".NET (solutions and projects)",
        protected_paths=["bin/", "obj/", "**/bin/", "**/obj/"],
        vars={
            "solution": {"find": {"paths": _SOLUTIONS}},
            "test_project": {"find": {"paths": _DOTNET_PROJECTS, "name_has": ["test"], "text_has": ["microsoft.net.test.sdk"]}},
            "project": {"find": {"paths": _DOTNET_PROJECTS}},
            "target": {"first": [
                [_count(_DOTNET_TOP, 1), ""],
                [_all(_count(_SOLUTIONS, 1), _count(["*.sln"], 1)), ""],
                [_var("solution"), " {solution}"],
                [_var("test_project"), " {test_project}"],
            ], "default": " {project}"},
        },
        checks=[
            _check("build", "dotnet build{target}", "medium", "needs the .NET SDK"),
            _check("test", "dotnet test{target}", "high", "test project: {test_project}", when=_var("test_project")),
            _check("test", "dotnet test{target}", "low", "no test project detected"),
        ],
    ),
    _entry(
        "rust", ["Cargo.toml"], "Rust", evidence=["Cargo.lock"], protected_paths=["target/"],
        checks=[_check("test", "cargo test", "high", "needs the Rust toolchain"), _check("build", "cargo build", "medium")],
    ),
    _entry(
        "go", ["go.mod"], "Go", protected_paths=["vendor/"],
        checks=[_check("test", "go test ./...", "high", "needs the Go toolchain"), _check("build", "go build ./...", "medium")],
    ),
    _entry(
        "java", ["pom.xml"] + _GRADLE, "Java (Maven / Gradle)", protected_paths=["target/", "build/", ".gradle/", "out/"],
        vars={
            "mvn_wrapper": {"first": [[_x("mvnw", "mvnw.cmd"), " (wrapper present: mvnw)"]]},
            "gradle_wrapper": {"first": [[_x("gradlew", "gradlew.bat"), " (wrapper present: gradlew)"]]},
        },
        checks=[
            _check("test", "mvn test", "high", "Maven{mvn_wrapper}", when=_x("pom.xml")),
            _check("test-gradle", "gradle test", "medium", "Gradle{gradle_wrapper}", when=_all(_x("pom.xml"), _x(*_GRADLE))),
            _check("test", "gradle test", "medium", "Gradle{gradle_wrapper}", when=_x(*_GRADLE)),
        ],
    ),
    _entry(
        "cmake", ["CMakeLists.txt"], "C / C++ (CMake)", protected_paths=["build/", "out/", "cmake-build-*/"],
        checks=[
            _check("build", "cmake -S . -B build && cmake --build build", "medium", "out-of-source build in build/"),
            _check("test", "ctest --test-dir build --output-on-failure", "medium", "enable_testing() found; build first",
                   when=_text(_CMAKE_FILES, contains=["enable_testing", "include(ctest)"])),
        ],
    ),
    _entry(
        "android", ["**/AndroidManifest.xml"], "Android (Gradle)", when=_x(*_GRADLE),
        protected_paths=["build/", "*/build/", ".gradle/", ".cxx/"],
        checks=[
            _check("test", "gradle testDebugUnitTest", "medium", "JVM unit tests of the debug variant; needs the Android SDK"),
            _check("lint", "gradle lintDebug", "low", "Android lint; needs the Android SDK"),
            _check("test-instrumented", "gradle connectedDebugAndroidTest", "low", "instrumented tests need a device or an emulator"),
        ],
    ),
    _entry("kotlin", ["**/*.kt"], "Kotlin", when=_x("pom.xml", *_GRADLE)),
    _entry(
        "swift", ["Package.swift", "*.xcodeproj", "*.xcworkspace"], "Swift", evidence=["Package.resolved"],
        protected_paths=[".build/", "DerivedData/", ".swiftpm/"],
        vars={"xcode_workspace": {"find": {"paths": ["*.xcworkspace"]}}, "xcode_project": {"find": {"paths": ["*.xcodeproj"]}}},
        checks=[
            _check("build", "swift build", "medium", "Swift package; needs the Swift toolchain", when=_x("Package.swift")),
            _check("test", "swift test", "high", "Swift package with a Tests folder", when=_all(_x("Package.swift"), _x("Tests/"))),
            _check("test", "swift test", "medium", "Swift package without a Tests folder", when=_x("Package.swift")),
            _check("test", "xcodebuild test -workspace {xcode_workspace} -scheme <scheme> -destination <destination>", "low",
                   "template: complete <scheme> and <destination>; needs the Apple developer tools", when=_var("xcode_workspace")),
            _check("test", "xcodebuild test -project {xcode_project} -scheme <scheme> -destination <destination>", "low",
                   "template: complete <scheme> and <destination>; needs the Apple developer tools", when=_var("xcode_project")),
        ],
    ),
    _entry(
        "ruby", ["Gemfile"], "Ruby", evidence=["Gemfile.lock", ".ruby-version"], protected_paths=[".bundle/", "vendor/bundle/"],
        checks=[
            _check("test", "bundle exec rspec", "high", "RSpec configuration or spec folder found", when=_x(".rspec", "spec/")),
            _check("test", "bundle exec rake test", "medium", "Rakefile and test folder found", when=_all(_x("Rakefile"), _x("test/"))),
            _check("lint", "bundle exec rubocop", "medium", "RuboCop configuration found", when=_x(".rubocop.yml")),
        ],
    ),
    _entry(
        "php", ["composer.json"], "PHP", evidence=["composer.lock", "phpunit.xml", "phpunit.xml.dist"], protected_paths=["vendor/"],
        vars={"script_test": _json("composer.json", "scripts.test")},
        checks=[
            _check("test", "composer test", "high", "scripts.test: {script_test}", when=_var("script_test")),
            _check("test", "vendor/bin/phpunit", "medium", "PHPUnit configuration found", when=_x("phpunit.xml", "phpunit.xml.dist")),
        ],
    ),
    _entry(
        "dart", ["pubspec.yaml"], "Dart", when=_not(_FLUTTER), evidence=["pubspec.lock"],
        protected_paths=[".dart_tool/", "build/", ".pub-cache/"],
        checks=[
            _check("test", "dart test", "high", "test folder found", when=_x("test/")),
            _check("test", "dart test", "medium", "no test folder found"),
            _check("lint", "dart analyze", "medium", "static analysis; needs the Dart SDK"),
        ],
    ),
    _entry(
        "flutter", ["pubspec.yaml"], "Flutter", when=_FLUTTER, evidence=["pubspec.lock"],
        protected_paths=[".dart_tool/", "build/", ".pub-cache/"],
        checks=[
            _check("test", "flutter test", "high", "test folder found", when=_x("test/")),
            _check("test", "flutter test", "medium", "no test folder found"),
            _check("lint", "flutter analyze", "medium", "static analysis; needs the Flutter SDK"),
        ],
    ),
    _entry(
        "elixir", ["mix.exs"], "Elixir", evidence=["mix.lock"], protected_paths=["_build/", "deps/", ".elixir_ls/"],
        checks=[
            _check("test", "mix test", "high", "needs Elixir and Mix"),
            _check("lint", "mix format --check-formatted", "medium", "formatting only"),
        ],
    ),
    _entry(
        "scala", ["build.sbt"], "Scala (sbt)", evidence=["project/build.properties"],
        protected_paths=["target/", "project/target/", ".bsp/", ".bloop/", ".metals/"],
        checks=[_check("test", "sbt test", "high", "needs sbt"), _check("build", "sbt compile", "medium")],
    ),
    _entry(
        "r", ["DESCRIPTION", "renv.lock", "*.Rproj"], "R", when=_any(_x("renv.lock", "*.Rproj"), _R_PACKAGE),
        evidence=[".Rprofile", "NAMESPACE"], protected_paths=["renv/library/", "renv/staging/", ".Rproj.user/"],
        checks=[
            _check("test", 'Rscript -e "testthat::test_local()"', "medium", "testthat tests found; needs R and testthat", when=_x("tests/testthat/")),
            _check("check", 'Rscript -e "devtools::check()"', "low", "full package check: slow; needs devtools", when=_R_PACKAGE),
        ],
    ),
    _entry(
        "julia", ["Project.toml", "JuliaProject.toml"], "Julia", evidence=["Manifest.toml"],
        checks=[_check("test", 'julia --project -e "using Pkg; Pkg.test()"', "high", "test/runtests.jl found; needs Julia", when=_x("test/runtests.jl"))],
    ),
    _entry(
        "make", _MAKEFILES, "Make",
        vars={
            "make_test": {"first": [
                [_text(_MAKEFILES, regex=r"^test\s*:"), "test"], [_text(_MAKEFILES, regex=r"^tests\s*:"), "tests"],
                [_text(_MAKEFILES, regex=r"^check\s*:"), "check"]]},
            "make_build": {"first": [[_text(_MAKEFILES, regex=r"^build\s*:"), "build"], [_text(_MAKEFILES, regex=r"^all\s*:"), "all"]]},
            "make_lint": _recipe(_MAKEFILES, "lint", r"^lint\s*:"),
        },
        checks=[
            _check("test", "make {make_test}", "medium", "Makefile target {make_test}", when=_var("make_test")),
            _check("build", "make {make_build}", "medium", "Makefile target {make_build}", when=_var("make_build")),
            _check("lint", "make {make_lint}", "medium", "Makefile target {make_lint}", when=_var("make_lint")),
        ],
    ),
    _entry(
        "just", _JUSTFILES, "just (task runner)",
        vars={
            "just_test": _recipe(_JUSTFILES, "test", r"^test(\s[^:\n]*)?:"),
            "just_build": _recipe(_JUSTFILES, "build", r"^build(\s[^:\n]*)?:"),
            "just_lint": _recipe(_JUSTFILES, "lint", r"^lint(\s[^:\n]*)?:"),
        },
        checks=[
            _check("test", "just {just_test}", "medium", "justfile recipe {just_test}", when=_var("just_test")),
            _check("build", "just {just_build}", "medium", "justfile recipe {just_build}", when=_var("just_build")),
            _check("lint", "just {just_lint}", "medium", "justfile recipe {just_lint}", when=_var("just_lint")),
        ],
    ),
    _entry(
        "task", _TASKFILES, "Task (task runner)",
        vars={
            "task_test": _recipe(_TASKFILES, "test", r"^\s{2,4}test\s*:"),
            "task_build": _recipe(_TASKFILES, "build", r"^\s{2,4}build\s*:"),
            "task_lint": _recipe(_TASKFILES, "lint", r"^\s{2,4}lint\s*:"),
        },
        checks=[
            _check("test", "task {task_test}", "medium", "Taskfile task {task_test}", when=_var("task_test")),
            _check("build", "task {task_build}", "medium", "Taskfile task {task_build}", when=_var("task_build")),
            _check("lint", "task {task_lint}", "medium", "Taskfile task {task_lint}", when=_var("task_lint")),
        ],
    ),
    _entry(
        "meson", ["meson.build"], "C / C++ (Meson)", protected_paths=["builddir/", "build/"],
        checks=[
            _check("build", "meson setup builddir && meson compile -C builddir", "medium", "out-of-source build in builddir/"),
            _check("test", "meson test -C builddir", "medium", "needs the configured build folder"),
        ],
    ),
    _entry(
        "bazel", ["MODULE.bazel", "WORKSPACE", "WORKSPACE.bazel", ".bazelrc"], "Bazel",
        checks=[_check("test", "bazel test //...", "medium", "needs Bazel"), _check("build", "bazel build //...", "medium")],
    ),
    _entry(
        "docker", ["Dockerfile", "Dockerfile.*", "*.dockerfile"] + _COMPOSE, "Docker / Compose", evidence=[".dockerignore"],
        checks=[
            _check("compose-config", "docker compose config --quiet", "medium",
                   "validates the compose file without starting anything; needs Docker", when=_x(*_COMPOSE)),
            _check("lint", "hadolint Dockerfile", "medium", "hadolint configuration found; needs hadolint", when=_x(".hadolint.yaml", ".hadolint.yml")),
            _check("build", "docker build .", "low", "builds the image: slow and needs a running Docker daemon", when=_x("Dockerfile")),
        ],
    ),
    _entry(
        "terraform", ["**/*.tf"], "Terraform", evidence=[".terraform.lock.hcl"],
        protected_paths=[".terraform/", ".terragrunt-cache/", "**/.terraform/", "terraform.tfstate", "terraform.tfstate.backup"],
        checks=[
            _check("format", "terraform fmt -check -recursive", "medium", "formatting only; needs the terraform CLI"),
            _check("validate", "terraform validate", "medium", "needs terraform init -backend=false first"),
            _check("lint", "tflint", "medium", "TFLint configuration found; needs tflint", when=_x(".tflint.hcl")),
        ],
    ),
    _entry(
        "kubernetes", _KUSTOMIZATION + ["skaffold.yaml", "k8s/", "kubernetes/"], "Kubernetes manifests",
        vars={
            "kustomization": {"find": {"paths": _KUSTOMIZATION, "parent": True}},
            "manifest_dir": {"first": [[_x("k8s/"), "k8s"], [_x("kubernetes/"), "kubernetes"]], "default": "."},
        },
        checks=[
            _check("render", "kubectl kustomize {kustomization}", "medium", "renders the manifests without cluster access; needs kubectl",
                   when=_var("kustomization")),
            _check("validate", "kubeconform -strict -summary {manifest_dir}", "low", "schema validation; needs kubeconform"),
        ],
    ),
    _entry(
        "helm", ["Chart.yaml", "*/Chart.yaml", "*/*/Chart.yaml"], "Helm charts", evidence=["Chart.lock", "values.yaml"],
        vars={"chart": {"find": {"paths": ["Chart.yaml", "*/Chart.yaml", "*/*/Chart.yaml"], "parent": True}}},
        checks=[
            _check("lint", "helm lint {chart}", "high", "needs Helm"),
            _check("render", "helm template {chart}", "medium", "renders the templates locally"),
        ],
    ),
    _entry(
        "ansible", ["ansible.cfg", "roles/*/tasks/main.yml", "roles/*/tasks/main.yaml"] + _PLAYBOOKS, "Ansible",
        when=_any(_x("ansible.cfg", "roles/*/tasks/main.yml", "roles/*/tasks/main.yaml"), _text(_PLAYBOOKS, regex=r"^\s*-?\s*hosts\s*:")),
        evidence=["requirements.yml", "inventory/", "group_vars/"],
        vars={"playbook": {"find": {"paths": _PLAYBOOKS}}},
        checks=[
            _check("syntax", "ansible-playbook --syntax-check {playbook}", "medium", "static syntax check; needs Ansible", when=_var("playbook")),
            _check("lint", "ansible-lint", "medium", "ansible-lint configuration found; needs ansible-lint", when=_x(".ansible-lint")),
            _check("lint", "ansible-lint", "low", "needs ansible-lint", when=_var("playbook")),
        ],
    ),
    _entry(
        "mkdocs", ["mkdocs.yml", "mkdocs.yaml"], "MkDocs", protected_paths=["site/"],
        checks=[_check("docs-build", "mkdocs build --strict", "high", "builds the site and fails on warnings; needs mkdocs")],
    ),
    _entry(
        "sphinx", _SPHINX_CONF, "Sphinx", when=_text(_SPHINX_CONF, contains="sphinx"),
        protected_paths=["_build/", "docs/_build/", "doc/_build/"],
        vars={"sphinx_source": {"find": {"paths": _SPHINX_CONF, "text_has": ["sphinx"], "parent": True}}},
        checks=[_check("docs-build", "python -m sphinx -W -b html {sphinx_source} {sphinx_source}/_build/html", "medium",
                       "builds the HTML docs and fails on warnings; needs Sphinx")],
    ),
    _entry(
        "docusaurus", ["docusaurus.config.js", "docusaurus.config.ts", "docusaurus.config.mjs", "docusaurus.config.cjs"], "Docusaurus",
        protected_paths=[".docusaurus/", "build/"],
        checks=[_check("docs-build", "npx docusaurus build", "medium", "builds the site; needs the node dependencies installed")],
    ),
    _entry(
        "notebooks", ["**/*.ipynb"], "Jupyter notebooks", protected_paths=[".ipynb_checkpoints/"],
        checks=[_check("notebook-run", "jupyter nbconvert --to notebook --execute --stdout <notebook.ipynb>", "low",
                       "template: executes one notebook without writing a file; needs its kernel and data")],
    ),
]
