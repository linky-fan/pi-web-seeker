"use client";

import dynamic from "next/dynamic";
import { useTheme } from "@/hooks/useTheme";

interface HighlightedBlockProps {
  code: string;
  lang: string;
  isDark: boolean;
}

const HighlightedBlock = dynamic(
  () => import("@/lib/syntax-highlighting").then((mod) => {
    function Highlighted({ code, lang, isDark }: HighlightedBlockProps) {
      return (
        <mod.CodeHighlighter
          language={mod.normalizeLanguage(lang)}
          style={isDark ? mod.vscDarkPlus : mod.vs}
          showLineNumbers
          lineNumberStyle={{ color: "var(--text-dim)", fontStyle: "normal" }}
          customStyle={{
            margin: 0,
            padding: "10px 12px",
            fontSize: 12.5,
            lineHeight: 1.6,
            borderRadius: 0,
            background: "var(--bg-paint)",
          }}
          codeTagProps={{ style: { fontFamily: "var(--font-mono)" } }}
        >
          {code}
        </mod.CodeHighlighter>
      );
    }
    return { default: Highlighted };
  }),
  { ssr: false, loading: () => null },
);

export function CodeBlockHighlighter({ code, lang }: { code: string; lang: string }) {
  const { isDark } = useTheme();
  return <HighlightedBlock code={code} lang={lang} isDark={isDark} />;
}
