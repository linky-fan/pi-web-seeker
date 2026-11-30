import assert from "node:assert/strict";
import test from "node:test";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMath from "remark-math";

const { containsMath } = await import("../lib/markdown-math.ts");
const { markdownMathOptions } = await import("../lib/markdown.ts");

test("markdown math preserves prices while accepting display math", () => {
  const parser = unified().use(remarkParse).use(remarkMath, markdownMathOptions);
  const price = parser.parse("价格从 $5 到 $10");
  assert.equal(price.children[0].children[0].value, "价格从 $5 到 $10");
  assert.equal(parser.parse("$$\nx=1\n$$").children[0].type, "math");
});

test("detects display math only in the $$ form remark-math understands", () => {
  assert.equal(containsMath("before\n$$\nx = 1\n$$\nafter"), true);
  assert.equal(containsMath("start $$x$$ end"), true);
  // remark-math ignores backslash delimiters, so they must not load KaTeX.
  assert.equal(containsMath("inline \\(x+1\\) value"), false);
  assert.equal(containsMath("block \\[x^2\\] here"), false);
});

test("ignores plain prose, inline dollar amounts, and escaped delimiters", () => {
  assert.equal(containsMath("This costs $5 and $10."), false);
  assert.equal(containsMath("no math here"), false);
  assert.equal(containsMath(""), false);
  assert.equal(containsMath("escaped \\$$ not math"), false);
});

test("a Windows-style path or escaped backslash-paren is not treated as math", () => {
  assert.equal(containsMath("C:\\\\Users\\\\x"), false);
  assert.equal(containsMath("multiply \\\\(not math"), false);
});
