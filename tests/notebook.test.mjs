import assert from "node:assert/strict";
import test from "node:test";

const {
  NOTEBOOK_CELL_SOURCE_MAX_BYTES,
  NOTEBOOK_MAX_CELLS,
  NOTEBOOK_MAX_OUTPUTS,
  NOTEBOOK_OUTPUT_TEXT_MAX_BYTES,
  parseNotebook,
} = await import("../lib/notebook.ts");

function notebook(cells, metadata = {}) {
  return JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata, cells });
}

test("parses v4 cell sources and saved outputs", () => {
  const parsed = parseNotebook(notebook([
    { cell_type: "markdown", source: ["# Heading\n", "Text"] },
    {
      cell_type: "code",
      execution_count: 7,
      source: "print('hello')",
      outputs: [
        { output_type: "stream", name: "stdout", text: ["hello", "\n"] },
        { output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["[31mValueError: bad[0m"] },
        { output_type: "execute_result", data: { "text/plain": "fallback", "image/png": "aGVsbG8=" } },
      ],
    },
    { cell_type: "raw", source: "literal" },
  ], { kernelspec: { display_name: "Python 3" }, language_info: { name: "python" } }));

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.notebook.cells.map((cell) => [cell.type, cell.source]), [
    ["markdown", "# Heading\nText"],
    ["code", "print('hello')"],
    ["raw", "literal"],
  ]);
  assert.equal(parsed.notebook.kernelName, "Python 3");
  assert.equal(parsed.notebook.language, "python");
  assert.equal(parsed.notebook.cells[1].executionCount, 7);
  assert.deepEqual(parsed.notebook.cells[1].outputs[0], { kind: "text", text: "hello\n", name: "stdout", truncated: false });
  assert.equal(parsed.notebook.cells[1].outputs[1].kind, "text");
  if (parsed.notebook.cells[1].outputs[1].kind === "text") {
    assert.equal(parsed.notebook.cells[1].outputs[1].text.includes(""), false);
    assert.equal(parsed.notebook.cells[1].outputs[1].text, "ValueError: bad");
  }
  assert.deepEqual(parsed.notebook.cells[1].outputs[2], { kind: "image", mime: "image/png", data: "aGVsbG8=", encoding: "base64" });
});

test("uses cleaned tracebacks and falls back to exception summaries", () => {
  const parsed = parseNotebook(notebook([{
    cell_type: "code",
    source: "raise ValueError()",
    outputs: [
      { output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["\\u001b[31mValueError: bad\\u001b[0m"] },
      { output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["Traceback (most recent call last):", "  cell 1", "ValueError: bad"] },
      { output_type: "error", ename: "TypeError", evalue: "fallback", traceback: [] },
    ],
  }]));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const outputs = parsed.notebook.cells[0].outputs;
  assert.deepEqual(outputs.map((output) => output.kind === "text" ? output.text : ""), [
    "ValueError: bad",
    "Traceback (most recent call last):\n  cell 1\nValueError: bad",
    "TypeError: fallback",
  ]);
  assert.equal(JSON.stringify(outputs).includes("\\u001b"), false);
});

test("reports invalid JSON, malformed structures, and unsupported versions", () => {
  assert.deepEqual(parseNotebook("{"), { ok: false, reason: "invalid-json" });
  assert.deepEqual(parseNotebook(JSON.stringify({ nbformat: 4, cells: "no" })), { ok: false, reason: "invalid-structure" });
  assert.deepEqual(parseNotebook(JSON.stringify({ nbformat: 3, cells: [] })), { ok: false, reason: "unsupported-version" });
});

test("prefers static MIME representations and accepts raw SVG", () => {
  const parsed = parseNotebook(notebook([{
    cell_type: "code",
    source: "",
    outputs: [
      { output_type: "display_data", data: { "text/html": "<b>active</b>", "text/plain": "plain", "image/png": "cG5n" } },
      { output_type: "display_data", data: { "text/html": "<b>active</b>", "image/svg+xml": "<svg></svg>" } },
      { output_type: "display_data", data: { "text/html": "<b>static</b>" } },
    ],
  }]));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const outputs = parsed.notebook.cells[0].outputs;
  assert.deepEqual(outputs[0], { kind: "image", mime: "image/png", data: "cG5n", encoding: "base64" });
  assert.deepEqual(outputs[1], { kind: "image", mime: "image/svg+xml", data: "<svg></svg>", encoding: "utf8" });
  assert.deepEqual(outputs[2], { kind: "html", html: "<b>static</b>" });
});

test("bounds cell source and saved text output", () => {
  const parsed = parseNotebook(notebook([{
    cell_type: "code",
    source: "x".repeat(NOTEBOOK_CELL_SOURCE_MAX_BYTES + 10),
    outputs: [{ output_type: "stream", text: "y".repeat(NOTEBOOK_OUTPUT_TEXT_MAX_BYTES + 10) }],
  }]));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const cell = parsed.notebook.cells[0];
  assert.equal(cell.source.length, NOTEBOOK_CELL_SOURCE_MAX_BYTES);
  assert.equal(cell.sourceTruncated, true);
  assert.equal(cell.outputs[0].kind, "text");
  if (cell.outputs[0].kind === "text") {
    assert.equal(cell.outputs[0].text.length, NOTEBOOK_OUTPUT_TEXT_MAX_BYTES);
    assert.equal(cell.outputs[0].truncated, true);
  }
  assert.equal(parsed.notebook.truncatedOutputs, 1);
});

test("caps cell and output counts", () => {
  const cells = Array.from({ length: NOTEBOOK_MAX_CELLS + 1 }, () => ({ cell_type: "raw", source: "" }));
  cells[0] = {
    cell_type: "code",
    source: "",
    outputs: Array.from({ length: NOTEBOOK_MAX_OUTPUTS + 1 }, () => ({ output_type: "stream", text: "x" })),
  };
  const parsed = parseNotebook(notebook(cells));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.notebook.cells.length, NOTEBOOK_MAX_CELLS);
  assert.equal(parsed.notebook.omittedCells, 1);
  assert.equal(parsed.notebook.cells[0].outputs.length, NOTEBOOK_MAX_OUTPUTS + 1);
  assert.equal(parsed.notebook.omittedOutputs, 1);
});
