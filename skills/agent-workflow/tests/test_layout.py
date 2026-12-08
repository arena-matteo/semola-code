"""Tests for wflib.layout: layouts, path mapping and path-token rendering.

Path tokens are assembled at run time on purpose: this file is itself rendered when the skill is installed in
another layout, so it must not contain a literal category directory followed by a slash and a name.
"""
from __future__ import annotations

import os
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wflib import layout as L  # noqa: E402
from wflib.manifest import load_manifest  # noqa: E402

SK, AG, IN = "skills", "agents", "instructions"
CTX = "project-context" + ".md"
SKILL_DIR = Path(__file__).resolve().parents[1]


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


class RenderTests(unittest.TestCase):
    def test_github_rewrites_validator_path(self):
        source = "run python " + p(SK, "agent-workflow", "validate_handoff.py") + " first"
        expected = "run python " + p(".github", SK, "agent-workflow", "validate_handoff.py") + " first"
        self.assertEqual(L.render_text(source, L.GITHUB), expected)

    def test_all_categories_and_context_are_rewritten(self):
        source = "\n".join([p(AG, "planner.agent.md"), p(IN, "x.instructions.md"), p(SK, "a", "SKILL.md"), "read " + CTX + "."])
        expected = "\n".join([
            p(".github", AG, "planner.agent.md"), p(".github", IN, "x.instructions.md"),
            p(".github", SK, "a", "SKILL.md"), "read " + p(".github", CTX) + ".",
        ])
        self.assertEqual(L.render_text(source, L.GITHUB), expected)

    def test_urls_prefixed_and_relative_paths_are_left_alone(self):
        samples = [
            "see https://x/" + SK + "/y",
            "see " + p(".github", SK, "z"),
            "see ../" + p(SK, "z"),
            "see a-" + p(SK, "z"),
            "see " + p("docs", AG, "z"),
            "see C:\\" + SK + "\\z",
            "see " + "project-context" + ".example.md",
            "see " + CTX + ".bak",
            "see my-" + CTX,
            "see " + p(".github", CTX),
        ]
        for sample in samples:
            with self.subTest(sample=sample):
                self.assertEqual(L.render_text(sample, L.GITHUB), sample)

    def test_follow_character_rules(self):
        untouched = ["the `" + SK + "/` folder", SK + "/ and more", "end with " + SK + "/", p(SK, "") + "/x"]
        for sample in untouched:
            with self.subTest(sample=sample):
                self.assertEqual(L.render_text(sample, L.GITHUB), sample)
        rewritten = [p(SK, "*"), p(SK, "<name>", "SKILL.md"), p(SK, "{a,b}"), p(SK, ".hidden"), p(SK, "_x"), p(SK, "-x"), p(SK, "7z")]
        for sample in rewritten:
            with self.subTest(sample=sample):
                self.assertEqual(L.render_text(sample, L.GITHUB), ".github/" + sample)

    def test_context_token_rules(self):
        self.assertEqual(L.render_text("open " + CTX + " now", L.GITHUB), "open " + p(".github", CTX) + " now")
        self.assertEqual(L.render_text("(" + CTX + ")", L.GITHUB), "(" + p(".github", CTX) + ")")
        self.assertEqual(L.render_text(CTX, L.GITHUB), p(".github", CTX))

    def test_template_layout_is_identity(self):
        source = p(SK, "a", "SKILL.md") + " " + p(AG, "x.agent.md") + " " + CTX + " https://x/" + SK + "/y"
        self.assertIs(L.render_text(source, L.TEMPLATE), source)

    def test_idempotent(self):
        custom = L.Layout("ai/" + AG, "ai/" + IN, "ai/" + SK, "ai/docs/context.md")
        source = "\n".join([p(SK, "a"), p(AG, "b"), p(IN, "c"), CTX, "(" + p(SK, "*") + ")", "`" + p(AG, "<x>") + "`"])
        for layout in (L.GITHUB, custom, L.Layout(".claude/" + AG, ".claude/" + IN, ".claude/" + SK, ".claude/" + CTX)):
            with self.subTest(layout=layout.to_dict()):
                once = L.render_text(source, layout)
                self.assertNotEqual(once, source)
                self.assertEqual(L.render_text(once, layout), once)

    def test_newline_style_is_preserved_exactly(self):
        for newline in ("\n", "\r\n", "\r"):
            source = newline.join(["first " + p(SK, "a"), "", "second " + CTX, "last " + p(AG, "x"), ""])
            rendered = L.render_text(source, L.GITHUB)
            self.assertEqual(rendered.split(newline)[0], "first " + p(".github", SK, "a"))
            self.assertEqual(rendered.count(newline), source.count(newline))
            self.assertEqual(rendered.replace(".github/", ""), source)
        mixed = "a " + p(SK, "x") + "\r\nb " + p(SK, "y") + "\nc\r\n"
        self.assertEqual(L.render_text(mixed, L.GITHUB).replace(".github/", ""), mixed)

    def test_render_bytes_only_touches_text_extensions(self):
        data = ("x " + p(SK, "a") + "\r\n").encode("utf-8")
        expected = ("x " + p(".github", SK, "a") + "\r\n").encode("utf-8")
        for name in ("a.md", "b.PY", "c.json", "d.yml", "e.yaml", "f.txt"):
            with self.subTest(name=name):
                self.assertEqual(L.render_bytes(name, data, L.GITHUB), expected)
        for name in ("a.zip", "b.png", "c", "d.toml", "e.cfg"):
            with self.subTest(name=name):
                self.assertEqual(L.render_bytes(name, data, L.GITHUB), data)
        self.assertEqual(L.render_bytes("a.md", data, L.TEMPLATE), data)

    def test_render_bytes_keeps_bom_and_ignores_undecodable_data(self):
        bom = b"\xef\xbb\xbf" + ("x " + p(SK, "a")).encode("utf-8")
        self.assertEqual(L.render_bytes("a.md", bom, L.GITHUB), b"\xef\xbb\xbf" + ("x " + p(".github", SK, "a")).encode("utf-8"))
        broken = b"\xff\xfe " + p(SK, "a").encode("utf-8")
        self.assertEqual(L.render_bytes("a.md", broken, L.GITHUB), broken)

    def test_render_variants(self):
        raw = "use " + p(SK, "a")
        self.assertEqual(L.render_variants(raw, L.GITHUB), [raw, "use " + p(".github", SK, "a")])
        self.assertEqual(L.render_variants(raw, L.TEMPLATE), [raw])
        self.assertEqual(L.render_variants("nothing here", L.GITHUB), ["nothing here"])


class PathMappingTests(unittest.TestCase):
    def test_installed_path(self):
        self.assertEqual(L.installed_path(p(SK, "a", "SKILL.md"), L.GITHUB), p(".github", SK, "a", "SKILL.md"))
        self.assertEqual(L.installed_path(p(AG, "x.agent.md"), L.GITHUB), p(".github", AG, "x.agent.md"))
        self.assertEqual(L.installed_path(p(IN, "y.instructions.md"), L.GITHUB), p(".github", IN, "y.instructions.md"))
        self.assertEqual(L.installed_path(CTX, L.GITHUB), p(".github", CTX))
        self.assertEqual(L.installed_path(p(SK, "a"), L.TEMPLATE), p(SK, "a"))

    def test_paths_outside_the_layout_are_not_moved(self):
        for rel in ("README.md", "project-context" + ".example.md", "VERSION", p("history", "known-versions.json"), p("docs", SK, "x")):
            with self.subTest(rel=rel):
                self.assertEqual(L.installed_path(rel, L.GITHUB), rel)

    def test_template_path_round_trip(self):
        custom = L.Layout("tools/a", "tools/i", "tools/s", "tools/ctx.md")
        for layout in (L.TEMPLATE, L.GITHUB, custom):
            for rel in (p(SK, "a", "SKILL.md"), p(AG, "x.agent.md"), p(IN, "y.instructions.md"), CTX):
                with self.subTest(layout=layout.name, rel=rel):
                    self.assertEqual(L.template_path(L.installed_path(rel, layout), layout), rel)

    def test_template_path_is_none_for_foreign_paths(self):
        for rel in ("README.md", p("src", SK, "x"), p(".github", "workflows", "ci.yml"), p(".github", AG), "../x"):
            with self.subTest(rel=rel):
                self.assertIsNone(L.template_path(rel, L.GITHUB))
        self.assertIsNone(L.template_path(p(SK, "a"), L.GITHUB))
        self.assertIsNone(L.template_path(p(".github", SK, "a"), L.TEMPLATE))

    def test_clean_rel(self):
        self.assertEqual(L.clean_rel(".github\\" + AG + "\\"), ".github/" + AG)
        self.assertEqual(L.clean_rel("./a//b/./c"), "a/b/c")
        for bad in ("", "  ", "/abs", "C:/x", "a/../b", "..", "a/b:c", "a/b*", "a/b./c", None, 5):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    L.clean_rel(bad)


class LayoutValidationTests(unittest.TestCase):
    def test_presets(self):
        self.assertEqual(L.TEMPLATE.to_dict(), {"agents": AG, "instructions": IN, "skills": SK, "context": CTX})
        self.assertEqual(L.GITHUB.to_dict(), {
            "agents": ".github/" + AG, "instructions": ".github/" + IN, "skills": ".github/" + SK, "context": ".github/" + CTX})
        self.assertEqual((L.TEMPLATE.name, L.GITHUB.name), ("template", "github"))
        self.assertEqual(L.get_layout("github"), L.GITHUB)
        with self.assertRaises(ValueError):
            L.get_layout("nope")

    def test_round_trip_and_custom_name(self):
        custom = L.Layout.from_dict({"agents": ".claude/" + AG, "instructions": ".claude/" + IN, "skills": ".claude/" + SK, "context": CTX})
        self.assertEqual(custom.name, "custom")
        self.assertEqual(L.Layout.from_dict(custom.to_dict()), custom)
        with self.assertRaises(ValueError):
            L.Layout.from_dict({"agents": AG})
        with self.assertRaises(ValueError):
            L.Layout.from_dict("github")

    def test_invalid_layouts_are_rejected(self):
        invalid = [
            dict(agents="../outside"),
            dict(skills="/abs/" + SK),
            dict(skills="C:/" + SK),
            dict(agents=SK),                                  # same directory as skills
            dict(agents="x", instructions="x/sub"),           # nested
            dict(skills=".agent-workflow/" + SK),             # reserved
            dict(skills=".git/" + SK),
            dict(agents=IN, instructions="elsewhere"),        # would be rewritten twice
            dict(skills=SK + "/extra"),                       # would be rewritten twice
            dict(context=SK + "/" + CTX),                     # inside a managed directory
            dict(context="WORKFLOW_HANDOFFS/" + CTX),
        ]
        for kwargs in invalid:
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(ValueError):
                    L.Layout(**kwargs)

    def test_layout_is_hashable_and_frozen(self):
        self.assertEqual(len({L.GITHUB, L.Layout.from_dict(L.GITHUB.to_dict())}), 1)
        with self.assertRaises(Exception):
            L.GITHUB.agents = "x"  # type: ignore[misc]

    def test_custom_layout_replaces_only_the_named_locations(self):
        custom = L.custom_layout(L.GITHUB, agents=".claude/" + AG, skills=".claude/" + SK)
        self.assertEqual(custom.to_dict(), {
            "agents": ".claude/" + AG, "instructions": ".github/" + IN, "skills": ".claude/" + SK, "context": ".github/" + CTX})
        self.assertEqual(custom.name, "custom")
        self.assertIs(L.custom_layout(L.GITHUB), L.GITHUB)
        self.assertEqual(L.custom_layout(L.TEMPLATE, agents=AG, instructions=IN, skills=SK, context=CTX), L.TEMPLATE)  # naming a preset gives it
        for kwargs in (dict(agents="../x"), dict(skills=SK + "/extra"), dict(agents=""), dict(agents="x", instructions="x"), dict(context=".git/" + CTX)):
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(ValueError):
                    L.custom_layout(L.GITHUB, **kwargs)

    def test_each_custom_location_is_rendered_independently(self):
        layout = L.custom_layout(L.TEMPLATE, agents="ai/bots", skills="kit/skills", context="docs/ctx.md")
        source = " ".join([p(AG, "a.md"), p(IN, "b.md"), p(SK, "c.md"), CTX])
        self.assertEqual(L.render_text(source, layout), " ".join(["ai/bots/a.md", p(IN, "b.md"), "kit/skills/c.md", "docs/ctx.md"]))
        self.assertEqual(L.render_text(L.render_text(source, layout), layout), L.render_text(source, layout))
        self.assertEqual(L.installed_path(p(AG, "x"), layout), "ai/bots/x")
        self.assertEqual(L.template_path("ai/bots/x", layout), p(AG, "x"))
        self.assertIsNone(L.template_path(p(AG, "x"), layout))  # the template folder is not part of this layout
        self.assertEqual(L.template_path("docs/ctx.md", layout), CTX)


class EngineSourcesAreLayoutNeutralTests(unittest.TestCase):
    """The engine files are installed and rendered like any other file: rendering must not change them."""

    def test_rendering_does_not_alter_engine_files(self):
        wflib = SKILL_DIR / "wflib"
        names = ["layout.py", "discovery.py", "install.py", "manifest.py"] + sorted(path.name for path in wflib.glob("inst_*.py"))
        files = [wflib / name for name in names] + [SKILL_DIR / "tests" / name for name in ("test_layout.py", "test_discovery.py", "test_install.py")]
        custom = L.Layout("x/" + AG, "x/" + IN, "x/" + SK, "x/ctx.md")
        checked = 0
        for path in files:
            if not path.is_file():
                continue
            text = path.read_text(encoding="utf-8")
            for layout in (L.GITHUB, custom):
                with self.subTest(file=path.name, layout=layout.name):
                    self.assertEqual(L.render_text(text, layout), text)
            checked += 1
        self.assertGreaterEqual(checked, 3)


@unittest.skipUnless(HAS_REAL_TEMPLATE, "real template (MANIFEST.json) not available")
class RealTemplateRenderingTests(unittest.TestCase):
    def _texts(self):
        manifest = load_manifest(REAL_ROOT)
        for entry in manifest["files"]:
            if L.is_renderable(entry["path"]) and not entry.get("binary"):
                yield entry["path"], (REAL_ROOT / entry["path"]).read_bytes().decode("utf-8")

    def test_only_path_tokens_change(self):
        changed = 0
        for rel, text in self._texts():
            rendered = L.render_text(text, L.GITHUB)
            if rendered != text:
                changed += 1
            old_lines, new_lines = text.split("\n"), rendered.split("\n")
            self.assertEqual(len(old_lines), len(new_lines), rel)
            for number, (old, new) in enumerate(zip(old_lines, new_lines), 1):
                if old != new:
                    self.assertEqual(old.replace(".github/", ""), new.replace(".github/", ""), "%s:%d" % (rel, number))
            self.assertEqual(rendered.count("\r\n"), text.count("\r\n"), rel)
        self.assertGreater(changed, 5)

    def test_rendering_is_idempotent_and_template_layout_is_identity(self):
        custom = L.Layout("x/" + AG, "x/" + IN, "x/" + SK, "x/ctx.md")
        for rel, text in self._texts():
            for layout in (L.GITHUB, custom):
                once = L.render_text(text, layout)
                self.assertEqual(L.render_text(once, layout), once, "%s (%s)" % (rel, layout.name))
            self.assertEqual(L.render_text(text, L.TEMPLATE), text, rel)

    def test_skill_paths_are_rewritten_where_they_are_mentioned(self):
        folder = p(SK, "agent-workflow")
        token = re.compile(r"(?<![A-Za-z0-9_./\\-])" + re.escape(folder) + "/")
        mentions = 0
        for rel, text in self._texts():
            found = len(token.findall(text))
            if not found:
                continue
            mentions += found
            rendered = L.render_text(text, L.GITHUB)
            self.assertEqual(len(token.findall(rendered)), 0, rel)  # none is left unrendered
            self.assertEqual(rendered.count(p(".github", folder) + "/") - text.count(p(".github", folder) + "/"), found, rel)
        self.assertGreater(mentions, 0)


if __name__ == "__main__":
    unittest.main()
