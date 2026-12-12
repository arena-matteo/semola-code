"""Tests for generate.py and rubyregex.py (m1-language-registry, THINK 1-2).

No PyYAML and no network: the generator's input is given as Python objects. The translations
are run by Node (skipped when Node is missing) on cases written from Ruby's documentation, so
each construct is checked to match what Ruby matches.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate  # noqa: E402
import rubyregex  # noqa: E402

NODE = shutil.which("node")


def run_js(cases: list[tuple[dict, str]]) -> list[bool]:
    """Whether each translated pattern matches its text, in Node."""
    script = (
        "const c=JSON.parse(require('fs').readFileSync(0,'utf8'));"
        "console.log(JSON.stringify(c.map(([p,t])=>new RegExp(p.source,p.flags).test(t))))"
    )
    done = subprocess.run(
        [NODE, "-e", script], input=json.dumps(cases), text=True, capture_output=True, check=True
    )
    return json.loads(done.stdout)


# (Ruby pattern, text, does Ruby match)
CASES = [
    (r"\Afoo", "foo bar", True),
    (r"\Afoo", "x\nfoo", False),
    (r"foo\z", "a foo", True),
    (r"foo\z", "foo\n", False),
    (r"foo\Z", "foo\n", True),
    (r"foo\Z", "foo", True),
    (r"foo\Z", "foo\n\n", False),
    (r"^b", "a\nb", True),
    (r"^b", "a\rb", False),  # only "\n" ends a line in Ruby
    (r"a$", "a\nb", True),
    (r"a$", "a\rb", False),
    (r"a.b", "a\rb", True),
    (r"a.b", "a\nb", False),
    (r"(?m)a.b", "a\nb", True),
    (r"(?m:a.)b|c", "a\nb", True),
    (r"(?i:abc)d", "ABCd", True),
    (r"(?i:abc)d", "ABCD", False),
    (r"x(?i)ab|cd", "CD", True),  # an inline option reaches the next alternatives
    (r"x(?i)ab|cd", "xAB", True),
    (r"x(?i)ab|cd", "XAB", False),
    (r"(?i)hello", "HeLLo", True),
    (r"(?i)[a-c]+z", "ABCZ", True),
    (r"(?i:[a-c])z", "Bz", True),
    (r"a(?-i)b", "aB", False),
    (r"a*+a", "aaa", False),  # possessive: never gives back
    (r"a*+b", "aab", True),
    (r"(?:ab)++c", "ababc", True),
    (r"[\s&&[^\r\n]]+x", " \tx", True),
    (r"[\s&&[^\r\n]]+x", "\nx", False),
    (r"^[a-z&&[^aeiou]]+$", "bcd", True),
    (r"^[a-z&&[^aeiou]]+$", "bad", False),
    (r"a\sb", "a b", False),  # Ruby's \s is ASCII
    (r"a\sb", "a\tb", True),
    (r"a\Sb", "a b", True),
    (r"[\S]+", "abc", True),
    (r"x[\s\S]y", "x\ny", True),
    (r"^\h+$", "ff09", True),
    (r"^\h+$", "fg", False),
    (r"a{,2}b", "aab", True),
    (r"^a{,2}b", "aaab", False),
    (r"\#include", "#include <x>", True),
    (r"a\"b", 'a"b', True),
    (r"a{b", "a{b", True),
    (r"a}b", "a}b", True),
    (r"x]", "x]", True),
    (r"(?<n>ab)\k<n>", "abab", True),
    (r"(a)\1", "aa", True),
    (r"(?#comment)ab", "ab", True),
    (r"\bfoo\b", "a foo b", True),
    (r"\x41B", "AB", True),
]


@unittest.skipUnless(NODE, "node not found")
class TranslationTest(unittest.TestCase):
    def test_each_construct_matches_as_in_ruby(self) -> None:
        cases = [(rubyregex.translate(p), t) for p, t, _ in CASES]
        got = run_js(cases)
        for (pattern, text, want), result in zip(CASES, got):
            self.assertEqual(result, want, f"/{pattern}/ on {text!r}")

    def test_a_union_keeps_each_patterns_options(self) -> None:
        union = rubyregex.translate_union(["(?i)abc", "XYZ", "a*+a"])
        self.assertEqual(union["flags"], "u")
        self.assertEqual(
            run_js([(union, "ABC"), (union, "xyz"), (union, "XYZ"), (union, "aaa")]),
            [True, False, True, False],
        )


class UntranslatableTest(unittest.TestCase):
    def test_unknown_constructs_stop(self) -> None:
        for pattern in (r"(?x)a b", r"\Ga", r"[[:alpha:]]", r"\p{L}", r"(?>a)", r"a\Rb", r"(?i)a(?-i)b"):
            with self.assertRaises(rubyregex.Untranslatable, msg=pattern):
                rubyregex.translate(pattern)

    def test_unbalanced(self) -> None:
        for pattern in ("(a", "a)", "[a", "a\\"):
            with self.assertRaises(rubyregex.Untranslatable, msg=pattern):
                rubyregex.translate(pattern)

    def test_the_simple_form(self) -> None:
        self.assertEqual(rubyregex.translate("(?i)ab"), {"source": "ab", "flags": "iu"})
        self.assertEqual(rubyregex.translate("a.b")["source"], "a[^\\n]b")


LANGUAGES = {
    "C": {"type": "programming", "extensions": [".c", ".h"], "aliases": ["c"], "codemirror_mode": "clike",
          "codemirror_mime_type": "text/x-csrc"},
    "C++": {"type": "programming", "extensions": [".cpp", ".h"], "aliases": ["cpp"]},
    "Objective-C": {"type": "programming", "extensions": [".m", ".h"]},
    "Dockerfile": {"type": "programming", "extensions": [".dockerfile"], "filenames": ["Dockerfile"], "aliases": ["Containerfile"]},
    "Shell": {"type": "programming", "extensions": [".sh"], "interpreters": ["bash", "sh"]},
    "JSON": {"type": "data", "extensions": [".json"]},
    "JSON with Comments": {"type": "data", "extensions": [".jsonc"], "group": "JSON"},
    "Text": {"type": "prose", "extensions": [".txt"], "aliases": ["fundamental"]},
    "Nothing": {"type": "other"},
    "Makefile": {"type": "programming", "filenames": ["Makefile"]},
}
HEURISTICS = {
    "named_patterns": {"objc": ["^@interface", "^#import"]},
    "disambiguations": [
        {
            "extensions": [".h"],
            "rules": [
                {"language": "Objective-C", "named_pattern": "objc"},
                {"language": "C++", "pattern": r"^\s*#include <(cstdint|string)>"},
                {"language": "C++", "and": [{"pattern": "class"}, {"negative_pattern": "struct"}]},
                {"language": ["C"]},
            ],
        }
    ],
}


class BuildTest(unittest.TestCase):
    def test_languages_ids_and_fields(self) -> None:
        reg = generate.build(LANGUAGES, HEURISTICS, ["C", "Shell", "Unknown"])
        by_id = {lang["id"]: lang for lang in reg["languages"]}
        self.assertEqual(
            sorted(by_id),
            ["c", "cpp", "dockerfile", "json", "json-with-comments", "makefile", "objective-c", "shell", "text"],
        )
        self.assertEqual(
            by_id["c"],
            {"id": "c", "name": "C", "type": "programming", "extensions": [".c", ".h"],
             "filenames": [], "interpreters": [], "loader": "clike", "mime": "text/x-csrc",
             "saveExtension": ".c"},
        )
        self.assertEqual(by_id["cpp"]["mime"], None)
        self.assertEqual(by_id["makefile"]["saveExtension"], None)
        self.assertEqual(by_id["json-with-comments"]["group"], "json")
        self.assertEqual(by_id["shell"]["interpreters"], ["bash", "sh"])
        self.assertEqual(reg["popular"], ["c", "shell"])
        self.assertEqual(reg["source"]["commit"], generate.COMMIT)
        self.assertEqual(reg["source"]["license"], "MIT")

    def test_heuristics_are_translated_with_ids(self) -> None:
        reg = generate.build(LANGUAGES, HEURISTICS, [])
        (h,) = reg["heuristics"]
        self.assertEqual(h["extensions"], [".h"])
        self.assertEqual([r["languages"] for r in h["rules"]], [["objective-c"], ["cpp"], ["cpp"], ["c"]])
        self.assertEqual(h["rules"][0]["test"], {"named": "objc"})
        self.assertNotIn("test", h["rules"][3])
        self.assertEqual(
            h["rules"][2]["test"],
            {"and": [{"pattern": {"source": "class", "flags": "u"}},
                     {"negativePattern": {"source": "struct", "flags": "u"}}]},
        )
        self.assertEqual(reg["namedPatterns"]["objc"]["flags"], "u")
        self.assertEqual(len(generate.patterns(reg)), 4)

    def test_errors(self) -> None:
        clash = dict(LANGUAGES, **{"c": {"type": "programming"}})
        with self.assertRaisesRegex(generate.GenerateError, "also the id"):
            generate.build(clash, HEURISTICS, [])
        unknown = {"disambiguations": [{"extensions": [".x"], "rules": [{"language": "Cobol"}]}]}
        with self.assertRaisesRegex(generate.GenerateError, "not in the registry"):
            generate.build(LANGUAGES, unknown, [])
        named = {"disambiguations": [{"extensions": [".x"], "rules": [{"language": "C", "named_pattern": "nope"}]}]}
        with self.assertRaisesRegex(generate.GenerateError, "unknown named pattern"):
            generate.build(LANGUAGES, named, [])
        bad = {"disambiguations": [{"extensions": [".x"], "rules": [{"language": "C", "pattern": r"\Gx"}]}]}
        with self.assertRaisesRegex(generate.GenerateError, r"\\G"):
            generate.build(LANGUAGES, bad, [])

    @unittest.skipUnless(NODE, "node not found")
    def test_node_check_passes_on_translated_patterns(self) -> None:
        generate.node_check(generate.build(LANGUAGES, HEURISTICS, []))


class CommittedRegistryTest(unittest.TestCase):
    def test_the_committed_registry_comes_from_the_pinned_commit(self) -> None:
        reg = json.loads(generate.OUT.read_text("utf-8"))
        self.assertEqual(reg["source"]["commit"], generate.COMMIT)
        self.assertEqual(reg["source"]["tag"], generate.TAG)
        self.assertGreater(len(reg["languages"]), 800)


if __name__ == "__main__":
    unittest.main()
