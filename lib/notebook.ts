import { REGISTERED_LANGUAGES } from "./code-languages";

export const NOTEBOOK_MAX_CELLS = 500;
export const NOTEBOOK_MAX_OUTPUTS = 500;
export const NOTEBOOK_CELL_SOURCE_MAX_BYTES = 128 * 1024;
export const NOTEBOOK_TOTAL_SOURCE_MAX_BYTES = 2 * 1024 * 1024;
export const NOTEBOOK_OUTPUT_TEXT_MAX_BYTES = 256 * 1024;
export const NOTEBOOK_OUTPUT_HTML_MAX_BYTES = 256 * 1024;
export const NOTEBOOK_OUTPUT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const NOTEBOOK_TOTAL_OUTPUT_MAX_BYTES = 4 * 1024 * 1024;

export type NotebookOutput =
  | { kind: "text"; text: string; name?: string; truncated?: boolean }
  | { kind: "image"; mime: string; data: string; encoding: "base64" | "utf8" }
  | { kind: "html"; html: string }
  | { kind: "omitted"; reason: "size" | "unsupported" };

export interface NotebookCell {
  type: "markdown" | "code" | "raw";
  source: string;
  sourceTruncated: boolean;
  executionCount: number | null;
  outputs: NotebookOutput[];
}

export interface ParsedNotebook {
  cells: NotebookCell[];
  omittedCells: number;
  omittedOutputs: number;
  truncatedOutputs: number;
  kernelName: string;
  language: string;
}

export type NotebookParseResult =
  | { ok: true; notebook: ParsedNotebook }
  | { ok: false; reason: "invalid-json" | "invalid-structure" | "unsupported-version" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sourceText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((part): part is string => typeof part === "string").join("");
  return "";
}

function boundedText(value: unknown, limit: number): { text: string; truncated: boolean } {
  const text = sourceText(value);
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength <= limit) return { text, truncated: false };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let end = Math.max(0, limit);
  while (end > 0) {
    try {
      return { text: decoder.decode(bytes.subarray(0, end)), truncated: true };
    } catch {
      end -= 1;
    }
  }
  return { text: "", truncated: true };
}

function mimeText(value: unknown): string {
  if (typeof value === "string" || Array.isArray(value)) return sourceText(value);
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return "";
  }
}

function cleanTraceback(value: string): string {
  return value
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\\u001b\[[0-?]*[ -/]*[@-~]/gi, "");
}

function errorOutput(value: Record<string, unknown>, byteLimit: number): { text: string; truncated: boolean } {
  const trace = Array.isArray(value.traceback)
    ? cleanTraceback(value.traceback.map((line) => sourceText(line)).join("\n")).trim()
    : "";
  const header = [sourceText(value.ename).trim(), sourceText(value.evalue).trim()].filter(Boolean).join(": ");
  return boundedText(trace || header, byteLimit);
}

const MIME_PRIORITY = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "text/plain",
  "application/json",
  "text/html",
] as const;

function outputFromMimeBundle(data: unknown, outputBudget: { remaining: number }): NotebookOutput {
  if (!isRecord(data)) return { kind: "omitted", reason: "unsupported" };
  for (const mime of MIME_PRIORITY) {
    if (!(mime in data)) continue;
    const value = data[mime];
    if (mime.startsWith("image/")) {
      if (typeof value !== "string") continue;
      const limit = Math.min(NOTEBOOK_OUTPUT_IMAGE_MAX_BYTES, outputBudget.remaining);
      const bounded = boundedText(value, limit);
      if (bounded.truncated) continue;
      outputBudget.remaining -= new TextEncoder().encode(value).byteLength;
      const encoding = mime === "image/svg+xml" && /^\s*</.test(value) ? "utf8" : "base64";
      return { kind: "image", mime, data: value, encoding };
    }
    if (mime === "text/html") {
      const bounded = boundedText(value, Math.min(NOTEBOOK_OUTPUT_HTML_MAX_BYTES, outputBudget.remaining));
      if (bounded.truncated) continue;
      outputBudget.remaining -= new TextEncoder().encode(bounded.text).byteLength;
      return { kind: "html", html: bounded.text };
    }
    const bounded = boundedText(mimeText(value), Math.min(NOTEBOOK_OUTPUT_TEXT_MAX_BYTES, outputBudget.remaining));
    outputBudget.remaining -= new TextEncoder().encode(bounded.text).byteLength;
    return { kind: "text", text: bounded.text, truncated: bounded.truncated };
  }
  return { kind: "omitted", reason: "size" };
}

function normalizeOutput(value: unknown, outputBudget: { remaining: number }): NotebookOutput[] {
  if (!isRecord(value) || typeof value.output_type !== "string") return [{ kind: "omitted", reason: "unsupported" }];
  if (value.output_type === "stream") {
    const bounded = boundedText(value.text, Math.min(NOTEBOOK_OUTPUT_TEXT_MAX_BYTES, outputBudget.remaining));
    outputBudget.remaining -= new TextEncoder().encode(bounded.text).byteLength;
    return [{ kind: "text", text: bounded.text, name: value.name === "stderr" ? "stderr" : "stdout", truncated: bounded.truncated }];
  }
  if (value.output_type === "error") {
    const { text, truncated } = errorOutput(value, Math.min(NOTEBOOK_OUTPUT_TEXT_MAX_BYTES, outputBudget.remaining));
    outputBudget.remaining -= new TextEncoder().encode(text).byteLength;
    return [{ kind: "text", text, truncated }];
  }
  if (value.output_type === "display_data" || value.output_type === "execute_result") {
    return [outputFromMimeBundle(value.data, outputBudget)];
  }
  return [{ kind: "omitted", reason: "unsupported" }];
}

export function parseNotebook(json: string): NotebookParseResult {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  if (!isRecord(value) || !Array.isArray(value.cells)) return { ok: false, reason: "invalid-structure" };
  if (value.nbformat !== 4) return { ok: false, reason: "unsupported-version" };

  const metadata = isRecord(value.metadata) ? value.metadata : {};
  const kernelspec = isRecord(metadata.kernelspec) ? metadata.kernelspec : {};
  const languageInfo = isRecord(metadata.language_info) ? metadata.language_info : {};
  const languageName = typeof languageInfo.name === "string" ? languageInfo.name.toLowerCase() : "python";
  const language = languageName === "python3" || languageName === "ipython"
    ? "python"
    : REGISTERED_LANGUAGES.includes(languageName) ? languageName : "text";
  const cells = value.cells.slice(0, NOTEBOOK_MAX_CELLS);
  const outputBudget = { remaining: NOTEBOOK_TOTAL_OUTPUT_MAX_BYTES };
  const sourceBudget = { remaining: NOTEBOOK_TOTAL_SOURCE_MAX_BYTES };
  let omittedOutputs = 0;
  let processedOutputCount = 0;
  const normalizedCells = cells.map((cell): NotebookCell => {
    const record = isRecord(cell) ? cell : {};
    const type = record.cell_type === "markdown" || record.cell_type === "code" ? record.cell_type : "raw";
    const source = boundedText(record.source, Math.min(NOTEBOOK_CELL_SOURCE_MAX_BYTES, sourceBudget.remaining));
    sourceBudget.remaining -= new TextEncoder().encode(source.text).byteLength;
    let outputs: NotebookOutput[] = [];
    if (type === "code" && Array.isArray(record.outputs)) {
      const remainingSlots = Math.max(0, NOTEBOOK_MAX_OUTPUTS - processedOutputCount);
      const visibleOutputs = record.outputs.slice(0, remainingSlots);
      processedOutputCount += visibleOutputs.length;
      outputs = visibleOutputs.flatMap((output) => normalizeOutput(output, outputBudget));
      omittedOutputs += outputs.filter((output) => output.kind === "omitted").length;
      const excess = record.outputs.length - visibleOutputs.length;
      if (excess > 0) {
        outputs.push({ kind: "omitted", reason: "size" });
        omittedOutputs += excess;
      }
    }
    return {
      type,
      source: source.text,
      sourceTruncated: source.truncated,
      executionCount: typeof record.execution_count === "number" && Number.isFinite(record.execution_count)
        ? record.execution_count
        : null,
      outputs,
    };
  });
  const truncatedOutputs = normalizedCells.reduce(
    (total, cell) => total + cell.outputs.filter((output) => output.kind === "text" && output.truncated).length,
    0,
  );

  return {
    ok: true,
    notebook: {
      cells: normalizedCells,
      omittedCells: Math.max(0, value.cells.length - normalizedCells.length),
      omittedOutputs,
      truncatedOutputs,
      kernelName: typeof kernelspec.display_name === "string" ? kernelspec.display_name : "",
      language,
    },
  };
}
