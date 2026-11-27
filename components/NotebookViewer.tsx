"use client";

import { useEffect, useMemo, useState, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import Image from "next/image";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { apiPath } from "@/lib/api-path";
import { useLocale } from "@/lib/i18n";
import { encodeFilePathForApi, getRelativeFilePath } from "@/lib/file-paths";
import {
  NOTEBOOK_CELL_SOURCE_MAX_BYTES,
  parseNotebook,
  type NotebookOutput,
} from "@/lib/notebook";
import { normalizeMarkdownMath } from "@/lib/markdown";
import { containsMath } from "@/lib/markdown-math";
import { CodeBlockHighlighter } from "./message-view/LazyCodeBlock";

interface NotebookViewerProps {
  filePath: string;
  cwd?: string;
}

interface FileData {
  content: string;
  size: number;
}

type NotebookRemarkPlugins = NonNullable<ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>;
type NotebookRehypePlugins = NonNullable<ComponentProps<typeof ReactMarkdown>["rehypePlugins"]>;

const NOTEBOOK_REMARK_PLUGINS: NotebookRemarkPlugins = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: true }],
];

const RAW_PREVIEW_MAX_CHARS = 256 * 1024;
const CODE_HIGHLIGHT_MAX_CHARS = 100 * 1024;
const HTML_OUTPUT_CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function NotebookViewer({ filePath, cwd }: NotebookViewerProps) {
  const { t } = useLocale();
  const [data, setData] = useState<FileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rawMode, setRawMode] = useState(false);
  const encodedPath = encodeFilePathForApi(filePath);
  const parsed = useMemo(() => data ? parseNotebook(data.content) : null, [data]);

  useEffect(() => {
    let disposed = false;
    const fetchNotebook = async () => {
      try {
        const response = await fetch(apiPath(`files/${encodedPath}?type=read`));
        const result = await response.json() as FileData & { error?: string };
        if (!response.ok || result.error) {
          if (!disposed) setError(response.status === 413 ? "notebook.fileTooLarge" : "notebook.loadFailed");
          return;
        }
        if (!disposed) {
          setData(result);
          setError(null);
        }
      } catch {
        if (!disposed) setError("notebook.loadFailed");
      } finally {
        if (!disposed) setLoading(false);
      }
    };

    setData(null);
    setError(null);
    setLoading(true);
    setRawMode(false);
    void fetchNotebook();

    const events = new EventSource(apiPath(`files/${encodedPath}?type=watch`));
    events.addEventListener("change", () => { void fetchNotebook(); });
    return () => {
      disposed = true;
      events.close();
    };
  }, [encodedPath]);

  if (loading) return <CenteredMessage>{t("notebook.loading")}</CenteredMessage>;
  if (error) return <CenteredMessage error>{t(error)}</CenteredMessage>;
  if (!data || !parsed) return null;

  const notebook = parsed.ok ? parsed.notebook : null;
  const sourceTruncatedCells = notebook?.cells.filter((cell) => cell.sourceTruncated).length ?? 0;
  const rawText = data.content.slice(0, RAW_PREVIEW_MAX_CHARS);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, overflow: "hidden", background: "var(--bg-paint)", color: "var(--text)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 34, padding: "4px 12px", borderBottom: "1px solid var(--border)", background: "var(--bg-panel-paint)", color: "var(--text-muted)", fontSize: 11, flexShrink: 0 }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)" }} title={filePath}>{getRelativeFilePath(filePath, cwd)}</span>
        {notebook && <span style={{ flexShrink: 0 }}>{t("notebook.cells", { count: notebook.cells.length })}</span>}
        {notebook?.kernelName && <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{notebook.kernelName}</span>}
        <span style={{ marginLeft: "auto", flexShrink: 0 }}>{formatSize(data.size)}</span>
        <button
          type="button"
          onClick={() => setRawMode((current) => !current)}
          style={{ padding: "3px 8px", border: "1px solid var(--border)", borderRadius: 5, background: rawMode ? "var(--bg-selected)" : "var(--bg-paint)", color: rawMode ? "var(--text)" : "var(--text-muted)", cursor: "pointer", fontSize: 11 }}
        >
          {rawMode ? t("notebook.notebookView") : t("notebook.rawJson")}
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: 16 }}>
        {rawMode ? (
          <>
            {data.content.length > RAW_PREVIEW_MAX_CHARS && <Notice>{t("notebook.rawTruncated")}</Notice>}
            {rawText.length <= CODE_HIGHLIGHT_MAX_CHARS
              ? <CodeBlockHighlighter code={rawText} lang="json" />
              : <pre style={plainOutputStyle}>{rawText}</pre>}
          </>
        ) : !parsed.ok ? (
          <CenteredMessage error>{t(`notebook.${parsed.reason === "invalid-json" ? "invalidJson" : parsed.reason === "unsupported-version" ? "unsupportedVersion" : "invalidStructure"}`)}</CenteredMessage>
        ) : (
          <>
            {(parsed.notebook.omittedCells > 0 || parsed.notebook.omittedOutputs > 0 || parsed.notebook.truncatedOutputs > 0 || sourceTruncatedCells > 0) && (
              <Notice>
                {parsed.notebook.omittedCells > 0 && <div>{t("notebook.omittedCells", { count: parsed.notebook.omittedCells })}</div>}
                {parsed.notebook.omittedOutputs > 0 && <div>{t("notebook.omittedOutputs", { count: parsed.notebook.omittedOutputs })}</div>}
                {parsed.notebook.truncatedOutputs > 0 && <div>{t("notebook.truncatedOutputs", { count: parsed.notebook.truncatedOutputs })}</div>}
                {sourceTruncatedCells > 0 && <div>{t("notebook.truncatedSources", { count: sourceTruncatedCells })}</div>}
              </Notice>
            )}
            <div style={{ display: "grid", gap: 12 }}>
              {parsed.notebook.cells.map((cell, index) => (
                <article key={index} style={{ overflow: "hidden", border: "1px solid var(--border)", borderRadius: 8, background: "color-mix(in srgb, var(--bg-panel) 48%, transparent)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 10px", borderBottom: "1px solid var(--border)", color: "var(--text-dim)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    <span>{t(`notebook.${cell.type}`)}</span>
                    {cell.type === "code" && <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", textTransform: "none" }}>{t("notebook.executionCount", { count: cell.executionCount == null ? " " : String(cell.executionCount) })}</span>}
                  </div>
                  {cell.type === "markdown"
                    ? <NotebookMarkdown source={cell.source} />
                    : cell.source.length <= CODE_HIGHLIGHT_MAX_CHARS
                      ? <CodeBlockHighlighter code={cell.source} lang={cell.type === "raw" ? "text" : parsed.notebook.language} />
                      : <pre style={plainOutputStyle}>{cell.source}</pre>}
                  {cell.sourceTruncated && <div style={{ padding: "4px 10px", color: "var(--text-dim)", fontSize: 10 }}>{t("notebook.sourceTruncated", { size: formatSize(NOTEBOOK_CELL_SOURCE_MAX_BYTES) })}</div>}
                  {cell.outputs.length > 0 && <div style={{ display: "grid", gap: 8, padding: 10, borderTop: "1px solid var(--border)" }}>
                    {cell.outputs.map((output, outputIndex) => <NotebookOutputView key={outputIndex} output={output} />)}
                  </div>}
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function NotebookMarkdown({ source }: { source: string }) {
  const { t } = useLocale();
  const needsMath = containsMath(source) || /(^|[^\\])\$[^$\n]+\$/.test(source);
  const [rehypePlugins, setRehypePlugins] = useState<NotebookRehypePlugins>([]);

  useEffect(() => {
    if (!needsMath) {
      setRehypePlugins((current) => current.length === 0 ? current : []);
      return;
    }
    let cancelled = false;
    void import("rehype-katex").then(({ default: rehypeKatex }) => {
      if (!cancelled) setRehypePlugins([rehypeKatex]);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [needsMath]);

  return (
    <div className="markdown-body" style={{ padding: "12px 14px" }}>
      <ReactMarkdown
        remarkPlugins={NOTEBOOK_REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
        components={{
          img: ({ src, alt }) => typeof src === "string" && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(src)
            ? <Image src={src} alt={alt ?? ""} width={1200} height={900} unoptimized style={{ maxWidth: "100%", maxHeight: 480, width: "auto", height: "auto" }} />
            : <span>{t("notebook.externalImageBlocked")}</span>,
        }}
      >
        {normalizeMarkdownMath(source)}
      </ReactMarkdown>
    </div>
  );
}

function NotebookOutputView({ output }: { output: NotebookOutput }) {
  const { t } = useLocale();
  const [htmlOpen, setHtmlOpen] = useState(false);

  if (output.kind === "omitted") return <Notice>{t(output.reason === "size" ? "notebook.outputTooLarge" : "notebook.unsupportedOutput")}</Notice>;
  if (output.kind === "image") {
    const src = output.encoding === "utf8"
      ? `data:${output.mime},${encodeURIComponent(output.data)}`
      : `data:${output.mime};base64,${output.data}`;
    return <Image src={src} alt={t("notebook.imageOutput")} width={1200} height={900} unoptimized style={{ display: "block", maxWidth: "100%", maxHeight: 480, width: "auto", height: "auto", objectFit: "contain" }} />;
  }
  if (output.kind === "html") {
    const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_OUTPUT_CSP}"></head><body>${output.html}</body></html>`;
    return (
      <div style={{ display: "grid", gap: 6 }}>
        <button type="button" onClick={() => setHtmlOpen((open) => !open)} style={{ justifySelf: "start", padding: "3px 7px", border: "1px solid var(--border)", borderRadius: 5, background: "var(--bg-paint)", color: "var(--text-muted)", cursor: "pointer", fontSize: 10 }}>
          {htmlOpen ? t("notebook.hideHtml") : t("notebook.showHtml")}
        </button>
        {htmlOpen && <iframe title={t("notebook.htmlOutput")} srcDoc={srcDoc} sandbox="" referrerPolicy="no-referrer" loading="lazy" style={{ width: "100%", height: 320, border: "1px solid var(--border)", borderRadius: 5, background: "white" }} />}
      </div>
    );
  }
  return (
    <pre style={{ ...plainOutputStyle, color: output.name === "stderr" ? "#f87171" : "var(--text)" }}>
      {output.name === "stderr" && <span style={{ display: "block", color: "#f87171", fontSize: 10 }}>{t("notebook.stderr")}</span>}
      {output.text}
      {output.truncated && <span style={{ display: "block", color: "var(--text-dim)", fontSize: 10 }}>{t("notebook.outputTruncated")}</span>}
    </pre>
  );
}

function CenteredMessage({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, color: error ? "#f87171" : "var(--text-muted)", fontSize: 13, textAlign: "center" }}>{children}</div>;
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div style={{ marginBottom: 12, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg-panel-paint)", color: "var(--text-muted)", fontSize: 11 }}>{children}</div>;
}

const plainOutputStyle: React.CSSProperties = {
  margin: 0,
  padding: "10px 12px",
  overflowX: "auto",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  background: "var(--bg-paint)",
  color: "var(--text)",
  font: "12px/1.55 var(--font-mono)",
};
