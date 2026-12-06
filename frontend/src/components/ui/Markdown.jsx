import { memo, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { cn } from "./cn.js";

const norm = (s) => String(s || "").replace(/\s+/g, " ").replace(/[–—]/g, "-").trim().toLowerCase();

// Convierte los localizadores que el LLM cita en linea, p. ej.
// [inventario.xlsx | Resumen | L1-L28], en enlaces #cite-N hacia la cita verificada.
export function linkCitations(content, citations) {
  if (!citations?.length || !content) return content;
  const byLocator = new Map(citations.map((c, i) => [norm(c.locator), i + 1]));
  return content.replace(/\[([^[\]\n]+?\|[^[\]\n]+?)\](?!\()/g, (match, inner) => {
    const key = norm(inner);
    let n = byLocator.get(key);
    if (!n) {
      // Coincidencia flexible: mismo nombre de fuente y mismo rango de lineas.
      const idx = citations.findIndex(
        (c) => key.startsWith(norm(c.source_name)) && c.line_start != null && key.includes(`l${c.line_start}-l${c.line_end}`),
      );
      if (idx >= 0) n = idx + 1;
    }
    return n ? `[${n}](#cite-${n})` : match;
  });
}

function CodeBlock({ children, ...props }) {
  const ref = useRef(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ref.current?.innerText || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* portapapeles no disponible */
    }
  };
  return (
    <div className="group/code relative">
      <pre ref={ref} {...props} className="scroll-thin">
        {children}
      </pre>
      <button
        type="button"
        onClick={copy}
        className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-md border border-line bg-raised/90 px-2 py-1 text-2xs text-muted opacity-0 transition-opacity group-hover/code:opacity-100 hover:text-ink focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        aria-label="Copiar código"
      >
        {copied ? <Check className="size-3 text-mint" /> : <Copy className="size-3" />}
        {copied ? "Copiado" : "Copiar"}
      </button>
    </div>
  );
}

function MarkdownBase({ content, citations, onCite, className }) {
  const source = useMemo(() => linkCitations(content, citations), [content, citations]);

  const components = useMemo(
    () => ({
      a({ node, href, children, ...props }) {
        if (href?.startsWith("#cite-")) {
          const n = Number(href.slice(6));
          const c = citations?.[n - 1];
          return (
            <button
              type="button"
              onClick={() => onCite?.(n)}
              className="mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] -translate-y-px items-center justify-center rounded-md border border-uv/40 bg-uv/15 px-1 align-middle text-[0.72em] font-semibold text-strong no-underline tabular transition-colors hover:border-uv hover:bg-uv/30"
              title={c ? `${c.source_name}, ${c.section}` : `Cita ${n}`}
              aria-label={`Ver cita ${n}${c ? `: ${c.source_name}` : ""}`}
            >
              {n}
            </button>
          );
        }
        const external = /^https?:\/\//.test(href || "");
        return (
          <a href={href} {...props} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {children}
          </a>
        );
      },
      table({ node, ...props }) {
        return (
          <div className="md-table-wrap scroll-thin">
            <table {...props} />
          </div>
        );
      },
      pre({ node, ...props }) {
        return <CodeBlock {...props} />;
      },
    }),
    [citations, onCite],
  );

  return (
    <div className={cn("md-body", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source || ""}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownBase);
