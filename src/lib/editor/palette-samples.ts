// Code samples for the Syntax Colors preview (m1-syntax-palettes, THINK decision 5): short, and
// written to show most categories (keywords, a class, a function defined and called, a method,
// member access, constants, numbers, strings with an escape, comments).

export const GENERAL_SAMPLE = "javascript";

export const PALETTE_SAMPLES: Readonly<Record<string, string>> = {
  javascript: `// Greets a user
import { format } from "./text.js";
const LIMIT = 3;
/** A greeter. */
class Greeter extends Base {
  constructor(name) { super(); this.name = name ?? "you"; }
  greet(times = 1) {
    for (let i = 0; i < Math.min(times, LIMIT); i++) {
      console.log(format(\`Hi \${this.name}\\n\`), /a+b/g.test("ab"), true, null);
    }
  }
}
export function main() { return new Greeter("Ada").greet(2); }
`,
  typescript: `// Greets a user
interface Named { name: string; age?: number }
const LIMIT: number = 3;
export class Greeter implements Named {
  constructor(public name: string) {}
  greet(times: number = 1): void {
    if (times > LIMIT) throw new Error("too many\\n");
    console.log(\`Hi \${this.name}\`, Math.max(times, 0), true, null);
  }
}
export function main(): void { new Greeter("Ada").greet(2); }
`,
  python: `# Greets a user
import math
LIMIT = 3

class Greeter(Base):
    """A greeter."""
    def __init__(self, name: str = "you") -> None:
        self.name = name

    @staticmethod
    def greet(times: int = 1) -> bool:
        for i in range(min(times, LIMIT)):
            print(f"Hi {i}\\n", math.pi, None)
        return True and not False

def main():
    Greeter("Ada").greet(2)
`,
  java: `// Greets a user
package demo;
import java.util.List;

public final class Greeter {
  private static final int LIMIT = 3;
  private final String name;
  /** Makes a greeter. */
  public Greeter(String name) { this.name = name; }
  public boolean greet(int times) {
    for (int i = 0; i < Math.min(times, LIMIT); i++) {
      System.out.println("Hi " + name + "\\n");
    }
    return true;
  }
}
`,
  rust: `// Greets a user
use std::fmt;
const LIMIT: u32 = 3;

/// A greeter.
pub struct Greeter { name: String }

impl Greeter {
    pub fn greet(&self, times: u32) -> bool {
        for i in 0..times.min(LIMIT) {
            println!("Hi {} {}\\n", self.name, i);
        }
        true
    }
}

fn main() { Greeter { name: "Ada".into() }.greet(2); }
`,
  go: `// Greets a user
package main

import "fmt"

const Limit = 3

type Greeter struct{ Name string }

func (g *Greeter) Greet(times int) bool {
	for i := 0; i < min(times, Limit); i++ {
		fmt.Printf("Hi %s\\n", g.Name)
	}
	return true
}

func main() { (&Greeter{Name: "Ada"}).Greet(2) }
`,
  c: `/* Greets a user */
#include <stdio.h>
#define LIMIT 3

struct greeter { const char *name; };

int greet(const struct greeter *g, int times) {
  for (int i = 0; i < times && i < LIMIT; i++) {
    printf("Hi %s\\n", g->name);
  }
  return 1;
}

int main(void) { struct greeter g = { "Ada" }; return greet(&g, 2); }
`,
  cpp: `// Greets a user
#include <iostream>
namespace demo {
constexpr int kLimit = 3;
class Greeter {
 public:
  explicit Greeter(std::string name) : name_(std::move(name)) {}
  bool Greet(int times) const {
    for (int i = 0; i < std::min(times, kLimit); ++i) std::cout << "Hi " << name_ << "\\n";
    return true;
  }
 private:
  std::string name_;
};
}  // namespace demo
int main() { return demo::Greeter("Ada").Greet(2) ? 0 : 1; }
`,
  csharp: `// Greets a user
using System;
namespace Demo {
  public sealed class Greeter {
    private const int Limit = 3;
    public string Name { get; }
    public Greeter(string name) => Name = name;
    public bool Greet(int times) {
      for (var i = 0; i < Math.Min(times, Limit); i++) Console.WriteLine($"Hi {Name}\\n");
      return true;
    }
  }
}
`,
  json: `{
  "name": "Ada",
  "age": 36,
  "admin": true,
  "manager": null,
  "tags": ["math", "engines"]
}
`,
  html: `<!doctype html>
<html lang="en">
  <!-- A greeting -->
  <body class="page">
    <h1 id="title">Hi &amp; welcome</h1>
    <a href="https://example.org">Link</a>
  </body>
</html>
`,
  css: `/* A greeting */
@media (min-width: 600px) {
  .page h1#title:hover {
    color: #c0392b;
    margin: 0 auto !important;
    font-size: 1.5rem;
  }
}
`,
  markdown: `# A greeting

Hi **Ada**, see the [docs](https://example.org) and \`code\`.

- one
- two
`,
  sql: `-- Greets the users
SELECT name, COUNT(*) AS visits
FROM users
WHERE age > 30 AND admin = TRUE
GROUP BY name
ORDER BY visits DESC;
`,
  shell: `#!/bin/sh
# Greets a user
LIMIT=3
greet() {
  for i in $(seq 1 "$LIMIT"); do
    echo "Hi $1 $i"
  done
}
greet "Ada" && exit 0
`,
  yaml: `# A greeting
name: Ada
age: 36
admin: true
tags:
  - math
  - "engines"
`,
};

/** The sample for a language: its own, else the general one. */
export function sampleFor(language: string): { language: string; text: string } {
  const own = PALETTE_SAMPLES[language];
  return own !== undefined
    ? { language, text: own }
    : { language: GENERAL_SAMPLE, text: PALETTE_SAMPLES[GENERAL_SAMPLE]! };
}
