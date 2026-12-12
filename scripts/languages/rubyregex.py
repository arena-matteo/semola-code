"""Ruby (Onigmo) regular expressions of Linguist's heuristics.yml as JavaScript ones.

m1-language-registry, THINK decision 2 (revision 2): every pattern is translated, none is dropped.
A construct this module does not know raises `Untranslatable`, so a new Linguist release that uses
one stops the generator instead of silently losing a rule.

What differs between Ruby and JavaScript, and how it is written here (the `u` flag is always
used, as Ruby works on characters; `m` is not needed, anchors are written out):

- `^`, `$`, `.`: in Ruby only "\\n" ends a line, and the dot matches everything else (JavaScript
  also stops at "\\r", U+2028, U+2029) -> `(?<![^\\n])`, `(?![^\\n])`, `[^\\n]`.
- `\\A`, `\\z`, `\\Z`: start and end of the text -> lookarounds on `[\\s\\S]`.
- `\\s`, `\\S`: ASCII white space in Ruby (JavaScript's also matches Unicode spaces) -> explicit
  classes. `\\h`, `\\H`: hexadecimal digit in Ruby (a letter in JavaScript) -> classes.
- `(?i)` at the very start -> the `i` flag; `(?i)` later, and `(?i:...)` -> every letter written
  as both cases (`a` -> `[aA]`, `[a-z]` -> `[a-zA-Z]`).
- `(?m)`, `(?m:...)`: Ruby's dot-all -> the dot written as `[\\s\\S]` in its scope; `(?-m)`, `(?-i)`
  end a scope (nothing is written).
- a list of patterns is Linguist's `Regexp.union` of separately compiled patterns: each is
  translated alone (its options written out) and the results are joined with `|`.
- possessive quantifiers `X*+`, `X++`, `X?+`, `X{n,m}+` -> `(?=(?<pN>X*))\\k<pN>`.
- class intersection `[A&&[^B]]` / `[A&&B]` -> `(?:(?=[...B])[A])`.
- `{` that is not a quantifier, lone `}` and `]` -> escaped; `{,m}` -> `{0,m}`.
- identity escapes of characters that are not syntax characters (`\\#`, `\\"`, `` \\` ``, `\\'`,
  `\\ `, `\\<`, ...) -> the character itself (the `u` flag refuses them).
"""

from __future__ import annotations

import re

SYNTAX = set("^$\\.*+?()[]{}|/")
CLASS_SYNTAX = set("\\]^-[")
WS = " \\t\\n\\r\\f\\v"
HEX = "0-9a-fA-F"


class Untranslatable(ValueError):
    """A Ruby construct with no translation here."""


def _fold(ch: str) -> str:
    """A literal character outside a class, case-insensitive."""
    if ch.isalpha() and ch.lower() != ch.upper() and len(ch.lower()) == 1 and len(ch.upper()) == 1:
        return f"[{ch.lower()}{ch.upper()}]"
    return _lit(ch)


def _lit(ch: str) -> str:
    return "\\" + ch if ch in SYNTAX else ch


def _class_lit(ch: str) -> str:
    return "\\" + ch if ch in CLASS_SYNTAX else ch


class _Translator:
    def __init__(self, src: str, inline: bool = False, prefix: str = "p") -> None:
        self.src = src
        self.inline = inline  # part of a union: no flags, options written out
        self.prefix = prefix
        self.i = 0
        self.groups = 0  # capturing groups seen, for numeric back-references
        self.possessive = 0
        self.backrefs = False
        self.global_i = False

    def error(self, what: str) -> Untranslatable:
        return Untranslatable(f"{what} at {self.i} in /{self.src}/")

    def peek(self, n: int = 0) -> str:
        j = self.i + n
        return self.src[j] if j < len(self.src) else ""

    # --- the whole pattern -------------------------------------------------------------------

    def run(self) -> tuple[str, str]:
        flags = "u"
        if self.src.startswith("(?i)") and not self.inline:
            self.i = 4
            flags = "iu"
            self.global_i = True
        out = self.sequence(fold=frozenset(), top=True)
        if self.i != len(self.src):
            raise self.error("unbalanced ')'")
        if self.possessive and self.backrefs:
            raise self.error("possessive quantifier with numeric back-references")
        return out, flags

    def sequence(self, fold: frozenset, top: bool = False) -> str:
        """Alternatives up to the closing ')' of the current group (not consumed)."""
        out: list[str] = []
        atom_start: int | None = None  # index in `out` where the last atom starts
        while self.i < len(self.src):
            c = self.peek()
            if c == ")":
                if top:
                    raise self.error("unbalanced ')'")
                break
            if c == "|":
                self.i += 1
                out.append("|")
                atom_start = None
                continue
            if c in "*+?" or (c == "{" and self.quantifier_at(self.i)):
                if atom_start is None:
                    raise self.error("quantifier without an atom")
                q = self.quantifier()
                if self.peek() == "+":  # possessive
                    self.i += 1
                    atom = "".join(out[atom_start:])
                    del out[atom_start:]
                    self.possessive += 1
                    name = f"{self.prefix}{self.possessive}"
                    out.append(f"(?=(?<{name}>(?:{atom}){q}))\\k<{name}>")
                else:
                    if self.peek() == "?":  # lazy
                        self.i += 1
                        q += "?"
                    out.append(q)
                atom_start = None
                continue
            atom_start = len(out)
            new_fold = self.atom(out, fold)
            if new_fold is not None:  # an inline (?i) switched the rest of this group
                fold = new_fold
                atom_start = None
        return "".join(out)

    def quantifier_at(self, j: int) -> bool:
        return re.match(r"\{(\d+|\d+,\d*|,\d+)\}", self.src[j:]) is not None

    def quantifier(self) -> str:
        c = self.peek()
        if c in "*+?":
            self.i += 1
            return c
        m = re.match(r"\{(\d*),?(\d*)\}", self.src[self.i :])
        assert m
        text = m.group(0)
        self.i += len(text)
        return "{0" + text[1:] if text.startswith("{,") else text

    def atom(self, out: list[str], fold: frozenset) -> frozenset | None:
        c = self.peek()
        if c == "\\":
            out.append(self.escape(in_class=False, fold=fold))
        elif c == "[":
            out.append(self.char_class(fold))
        elif c == "(":
            return self.group(out, fold)
        elif c == "{":  # not a quantifier (checked by the caller)
            self.i += 1
            out.append("\\{")
        elif c in "}]":
            self.i += 1
            out.append("\\" + c)
        elif c == "^":  # Ruby: only "\n" ends a line
            self.i += 1
            out.append("(?<![^\\n])")
        elif c == "$":
            self.i += 1
            out.append("(?![^\\n])")
        elif c == ".":  # Ruby's dot matches "\r" too, not "\n" (everything under (?m))
            self.i += 1
            out.append("[\\s\\S]" if "m" in fold else "[^\\n]")
        else:
            self.i += 1
            out.append(_fold(c) if "i" in fold else _lit(c))
        return None

    # --- groups ----------------------------------------------------------------------------

    def group(self, out: list[str], fold: frozenset) -> frozenset | None:
        rest = self.src[self.i :]
        m = re.match(r"\(\?([imx]*)(?:-([imx]*))?(:|\))", rest)
        if m and (m.group(1) or m.group(2) is not None):
            on, off, kind = m.group(1), m.group(2) or "", m.group(3)
            if "x" in on or "x" in off:
                raise self.error("inline option x")
            if "i" in off and self.global_i:
                raise self.error("(?-i) under a leading (?i)")
            self.i += len(m.group(0))
            inner_fold = (fold | set(on)) - set(off)
            if kind == ")":  # applies to the rest of the enclosing group
                return inner_fold
            body = self.sequence(inner_fold)
            self.close()
            out.append(f"(?:{body})")
            return None
        for prefix in ("(?:", "(?=", "(?!", "(?<=", "(?<!"):
            if rest.startswith(prefix):
                self.i += len(prefix)
                body = self.sequence(fold)
                self.close()
                out.append(f"{prefix}{body})")
                return None
        m = re.match(r"\(\?<([A-Za-z_]\w*)>", rest)
        if m:
            self.groups += 1
            self.i += len(m.group(0))
            body = self.sequence(fold)
            self.close()
            out.append(f"(?<{m.group(1)}>{body})")
            return None
        if rest.startswith("(?#"):
            end = self.src.find(")", self.i)
            if end < 0:
                raise self.error("unclosed comment")
            self.i = end + 1
            return None
        if rest.startswith("(?"):
            raise self.error("group kind " + rest[:4])
        self.groups += 1
        self.i += 1
        body = self.sequence(fold)
        self.close()
        out.append(f"({body})")
        return None

    def close(self) -> None:
        if self.peek() != ")":
            raise self.error("missing ')'")
        self.i += 1

    # --- escapes ---------------------------------------------------------------------------

    def escape(self, in_class: bool, fold: frozenset) -> str:
        self.i += 1
        c = self.peek()
        if c == "":
            raise self.error("trailing backslash")
        self.i += 1
        if not in_class:
            if c == "A":
                return "(?<![\\s\\S])"
            if c == "z":
                return "(?![\\s\\S])"
            if c == "Z":
                return "(?=\\n?(?![\\s\\S]))"
            if c in "bB":
                return "\\" + c
            if c.isdigit() and c != "0":
                self.backrefs = True
                return "\\" + c
            if c == "k":
                m = re.match(r"<([A-Za-z_]\w*)>", self.src[self.i :])
                if not m:
                    raise self.error("\\k without <name>")
                self.i += len(m.group(0))
                return "\\k" + m.group(0)
        if c == "s":
            return WS if in_class else f"[{WS}]"
        if c == "S":
            if in_class:
                raise self.error("\\S inside a class")
            return f"[^{WS}]"
        if c == "h":
            return HEX if in_class else f"[{HEX}]"
        if c == "H":
            if in_class:
                raise self.error("\\H inside a class")
            return f"[^{HEX}]"
        if c in "dDwW":
            return "\\" + c
        if c in "nrtfv0":
            return "\\" + c
        if c == "e":
            return "\\x1b"
        if c == "a":
            return "\\x07"
        if c == "x":
            m = re.match(r"[0-9A-Fa-f]{2}", self.src[self.i :])
            if not m:
                raise self.error("\\x without two hex digits")
            self.i += 2
            return "\\x" + m.group(0)
        if c == "u":
            m = re.match(r"[0-9A-Fa-f]{4}", self.src[self.i :])
            if not m:
                raise self.error("\\u without four hex digits")
            self.i += 4
            return "\\u" + m.group(0)
        if c.isalnum():
            raise self.error(f"escape \\{c}")
        # A punctuation or space character: itself.
        if in_class:
            return _class_lit(c)
        return _fold(c) if "i" in fold else _lit(c)

    # --- classes ---------------------------------------------------------------------------

    def char_class(self, fold: frozenset) -> str:
        """`[...]` with Ruby's intersection `&&`; returns JavaScript."""
        self.i += 1
        negate = False
        if self.peek() == "^":
            negate = True
            self.i += 1
        parts: list[list[str]] = [[]]  # items of each `&&` operand
        first = True
        while True:
            c = self.peek()
            if c == "":
                raise self.error("unclosed class")
            if c == "]" and not first:
                self.i += 1
                break
            first = False
            if c == "&" and self.peek(1) == "&":
                self.i += 2
                parts.append([])
                continue
            if c == "[":
                if self.peek(1) == ":":
                    raise self.error("POSIX bracket expression")
                nested = self.char_class(fold)
                parts[-1].append(("nested", nested))
                continue
            if c == "\\" and self.peek(1) in ("S", "H"):
                # A complement inside a class: a union with its own class (exact, see \\s).
                self.i += 2
                comp = f"[^{WS}]" if self.src[self.i - 1] == "S" else f"[^{HEX}]"
                parts[-1].append(("nested", comp))
                continue
            if c == "\\":
                parts[-1].append(("raw", self.escape(in_class=True, fold=fold)))
                continue
            self.i += 1
            if (
                self.peek() == "-"
                and self.peek(1) not in ("]", "")
                and self.peek(1) not in "\\["
            ):
                lo, hi = c, self.peek(1)
                self.i += 2
                parts[-1].append(("range", (lo, hi)))
            else:
                parts[-1].append(("char", c))

        def body(items) -> str:
            out = []
            for kind, value in items:
                if kind == "char":
                    out.append(_class_lit(value))
                    if "i" in fold and value.isalpha() and value.lower() != value.upper():
                        other = value.upper() if value.islower() else value.lower()
                        out.append(_class_lit(other))
                elif kind == "range":
                    lo, hi = value
                    out.append(f"{_class_lit(lo)}-{_class_lit(hi)}")
                    if (
                        "i" in fold
                        and lo.isalpha()
                        and hi.isalpha()
                        and lo.islower() == hi.islower()
                    ):
                        swap = str.upper if lo.islower() else str.lower
                        out.append(f"{swap(lo)}-{swap(hi)}")
                elif kind == "raw":
                    out.append(value)
                else:
                    raise self.error("nested class outside an intersection")
            return "".join(out)

        if len(parts) == 1:
            items = parts[0]
            if any(kind == "nested" for kind, _ in items):
                # [a[bc]] is a union in Ruby: flatten the nested classes.
                flat = [it for it in items if it[0] != "nested"]
                nested = [v for k, v in items if k == "nested"]
                plain = body(flat)
                alts = ([f"[{plain}]"] if plain else []) + nested
                union = "(?:" + "|".join(alts) + ")"
                return f"(?:(?!{union})[\\s\\S])" if negate else union
            text = body(items)
            return f"[{'^' if negate else ''}{text}]"
        operands = []
        for items in parts:
            if len(items) == 1 and items[0][0] == "nested":
                operands.append(items[0][1])
            else:
                operands.append(f"[{body(items)}]")
        head, *rest = operands
        expr = "".join(f"(?={o})" for o in rest) + head
        return f"(?:(?!{expr})[\\s\\S])" if negate else f"(?:{expr})"


def translate(pattern: str) -> dict:
    """{"source": ..., "flags": ...} for a Ruby pattern; raises Untranslatable."""
    source, flags = _Translator(pattern).run()
    return {"source": source, "flags": flags}


def translate_union(patterns: list[str]) -> dict:
    """Linguist's `Regexp.union(list.map { Regexp.new(s) })`: each pattern keeps its own options,
    so each is translated alone (options written out, no flags) and they are joined with '|'."""
    if len(patterns) == 1:
        return translate(patterns[0])
    parts = []
    for n, pattern in enumerate(patterns):
        source, _ = _Translator(pattern, inline=True, prefix=f"u{n}p").run()
        parts.append(f"(?:{source})")
    return {"source": "|".join(parts), "flags": "u"}
