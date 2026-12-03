"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CanvasChart, CanvasMetric, CanvasSketch } from "./CanvasVisuals";
import "./LocalCanvas.css";

const VisualCanvasStage = dynamic(
  () => import("./CanvasVisuals").then((mod) => mod.VisualCanvasStage),
  {
    ssr: false,
    loading: () => (
      <div className="zc-visual zc-visual-modern">
        <div className="zc-diagram-skeleton" role="status" aria-live="polite">
          <span className="zc-loading-spark" aria-hidden="true">
            ✦
          </span>
          <span>Loading interactive canvas…</span>
        </div>
      </div>
    ),
  },
);

function MetricsStrip({ metrics }: { metrics?: CanvasMetric[] }) {
  if (!metrics?.length) return null;
  return (
    <div className="zc-metrics" aria-label="Key metrics">
      {metrics.slice(0, 4).map((m, idx) => (
        <div key={idx} className={`zc-metric zc-metric-${m.tone || "gold"}`}>
          <span className="zc-metric-label">{m.label}</span>
          <div className="zc-metric-values">
            {m.before ? <span className="zc-metric-before">{m.before}</span> : null}
            {m.before ? (
              <span className="zc-metric-arrow" aria-hidden="true">
                →
              </span>
            ) : null}
            <strong className="zc-metric-now">{m.value}</strong>
            {m.delta ? <span className="zc-metric-delta">{m.delta}</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

export type CanvasKind =
  | "mermaid"
  | "sketch"
  | "chart"
  | "text"
  | "timeline"
  | "flow"
  | "compare"
  | "illustration";
export type CanvasLayout = "inline" | "replace" | "page";

export type CanvasItem = {
  label: string;
  detail: string;
  date?: string;
  citation?: number;
};

export type CanvasShape = {
  kind: "circle" | "rect" | "line" | "arrow" | "text";
  tone: "accent" | "ink" | "muted";
  x: number;
  y: number;
  r?: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  label?: string;
};

export type CanvasSource = {
  title: string;
  href: string;
};

export type CanvasResult = {
  id: string;
  question: string;
  title: string;
  answer: string;
  kind: CanvasKind;
  layout: CanvasLayout;
  look?: "handDrawn" | "classic";
  mermaid?: string;
  sketch?: CanvasSketch;
  chart?: CanvasChart;
  metrics?: CanvasMetric[];
  items: CanvasItem[];
  shapes: CanvasShape[];
  sources: CanvasSource[];
};

export type CanvasPromptState = {
  target: HTMLElement | null;
  text: string;
  range: Range | null;
  page: string;
  context: string;
  links?: string[];
  above: boolean;
  trigger: HTMLElement | null;
  x: number;
  y: number;
};

export type CanvasChangeState = {
  prompt: CanvasPromptState;
  result: CanvasResult;
};

type AuthState =
  | { state: "signed_out"; provider?: "claude" | "chatgpt" }
  | { state: "expired"; provider?: "claude" | "chatgpt" }
  | {
      state: "pending";
      provider: "claude";
      authorization_url: string;
      expires_at: number;
    }
  | { state: "authenticated"; provider?: "claude" | "chatgpt"; account_id?: string; expires_at?: number | null };

const FORMATS: Record<Exclude<CanvasKind, "text">, string> = {
  mermaid: "Mermaid diagram",
  sketch: "Excalidraw sketch",
  chart: "Data chart",
  timeline: "Timeline",
  flow: "Flow diagram",
  compare: "Visual comparison",
  illustration: "Diagram",
};

const SELECTION_PROMPTS = [
  {
    label: "Flowchart",
    query:
      "Visualize how this mechanism works as a concise Mermaid flowchart (kind: mermaid, look: handDrawn) with short 2-5 word labels, branching/decision nodes, and minimal text.",
  },
  {
    label: "Excalidraw diagram",
    query:
      "Draw an Excalidraw-style sketch diagram (kind: sketch) showing the components, actors, and relationships here with crisp short labels and minimal text.",
  },
  {
    label: "Chart / Graph",
    query:
      "Visualize the numbers, timings, limits, or tradeoffs here as an interactive data chart (kind: chart) with metric pills and minimal text.",
  },
  {
    label: "Compare visually",
    query:
      "Compare the approaches and tradeoffs visually using an Excalidraw sketch (kind: sketch) or Mermaid diagram with grouped boxes and minimal text.",
  },
];

const PAGE_PROMPTS = [
  {
    label: "Flowchart overview",
    query:
      "Visualize the core mechanism of this proposal as a concise Mermaid flowchart (kind: mermaid, look: handDrawn) with minimal text.",
  },
  {
    label: "Architecture sketch",
    query:
      "Create an Excalidraw-style sketch diagram (kind: sketch) of this proposal's architecture and key relationships with minimal text.",
  },
  {
    label: "Chart / Timeline",
    query:
      "Visualize the key parameters, timings, or upgrade milestones in this proposal as a data chart (kind: chart) or Mermaid timeline with minimal text.",
  },
];

const LOCAL_ENDPOINT = "/__zip_canvas/";
const HOSTED_ENDPOINT = "/api/canvas/";

function safeHref(value: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, window.location.href);
    return url.origin === window.location.origin ? url.href : null;
  } catch {
    return null;
  }
}

function normalizeAuth(data: Record<string, unknown>, mode: "local" | "hosted"): AuthState {
  const provider: "claude" | "chatgpt" =
    data.provider === "claude" ? "claude" : mode === "hosted" ? "claude" : "chatgpt";
  if (data.state === "authenticated") {
    return {
      state: "authenticated",
      provider,
      account_id: typeof data.account_id === "string" ? data.account_id : undefined,
      expires_at: typeof data.expires_at === "number" ? data.expires_at : null,
    };
  }
  if (data.state === "pending" && typeof data.authorization_url === "string") {
    return {
      state: "pending",
      provider: "claude",
      authorization_url: data.authorization_url,
      expires_at: typeof data.expires_at === "number" ? data.expires_at : Date.now() + 900_000,
    };
  }
  if (data.state === "expired") return { state: "expired", provider };
  if (typeof data.connected === "boolean") {
    return data.connected ? { state: "authenticated", provider } : { state: "signed_out", provider };
  }
  return { state: "signed_out", provider };
}

class CanvasRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function canvasRequest<T>(
  endpoint: string,
  path: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<T> {
  const response = await fetch(endpoint + path, {
    credentials: "same-origin",
    signal,
    ...(body !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data.error === "string") {
    throw new CanvasRequestError(data?.error || `Canvas request failed (${response.status}).`, response.status);
  }
  return data as T;
}

function Citation({
  item,
  sources,
  sourceId,
}: {
  item: CanvasItem;
  sources: CanvasSource[];
  sourceId: string;
}) {
  if (!item.citation) return null;
  const source = sources[item.citation - 1];
  if (!source) return null;
  const target = `${sourceId}-${item.citation}`;
  return (
    <>
      {" "}
      <sup>
        <a
          href={`#${target}`}
          className="zc-cite"
          aria-label={`Source ${item.citation}`}
          onClick={(event) => {
            event.preventDefault();
            const el = document.getElementById(target);
            if (el) {
              const details = el.closest("details");
              if (details) details.open = true;
              el.focus();
            }
          }}
        >
          [{item.citation}]
        </a>
      </sup>
    </>
  );
}

function Illustration({
  shapes,
  count,
  active,
}: {
  shapes: CanvasShape[];
  count: number;
  active: number;
}) {
  const arrowId = useId();
  const drawings = shapes.slice(0, 60).flatMap((shape, index) => {
    const { kind, x, y, x2, y2, r, width, height, tone, label } = shape || {};
    const inRange = (value: unknown, max: number): value is number =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
    if (!inRange(x, 640) || !inRange(y, 360)) return [];
    const color = tone === "accent" || tone === "muted" ? tone : "ink";
    const props = { className: `zc-shape-${color}`, strokeWidth: 1.8 };
    const caption =
      typeof label === "string" && label.trim() ? label.trim().slice(0, kind === "text" ? 64 : 28) : "";

    if (kind === "circle" && inRange(r, 320) && r > 0) {
      return (
        <g key={index}>
          <circle {...props} cx={x} cy={y} r={r} />
          {caption ? (
            <text className="zc-shape-label" x={x} y={y} textAnchor="middle" dominantBaseline="central">
              {caption}
            </text>
          ) : null}
        </g>
      );
    }
    if (kind === "rect" && inRange(width, 640) && inRange(height, 360) && width > 0 && height > 0) {
      return (
        <g key={index}>
          <rect {...props} x={x} y={y} width={width} height={height} rx={6} />
          {caption ? (
            <text
              className="zc-shape-label"
              x={x + width / 2}
              y={y + height / 2}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {caption}
            </text>
          ) : null}
        </g>
      );
    }
    if ((kind === "line" || kind === "arrow") && inRange(x2, 640) && inRange(y2, 360)) {
      return (
        <g key={index}>
          <line
            {...props}
            x1={x}
            y1={y}
            x2={x2}
            y2={y2}
            markerEnd={kind === "arrow" ? `url(#${arrowId})` : undefined}
          />
          {caption ? (
            <text
              className="zc-shape-label zc-shape-edge-label"
              x={(x + x2) / 2}
              y={(y + y2) / 2 - 11}
              textAnchor="middle"
            >
              {caption}
            </text>
          ) : null}
        </g>
      );
    }
    if (kind === "text" && caption) {
      return (
        <text
          key={index}
          className={`zc-shape-label zc-shape-text-${color}`}
          x={x}
          y={y}
          textAnchor="middle"
          dominantBaseline="central"
        >
          {caption}
        </text>
      );
    }
    return [];
  });

  if (!drawings.length && !count) return <p className="zc-empty-msg">No supported diagram shapes were returned.</p>;
  const slot = active % 12;
  const nodes = Array.from({ length: Math.min(count - active + slot, 12) }, (_, index) => ({
    x: 80 + (index % 4) * 160,
    y: 80 + Math.floor(index / 4) * 100,
  }));

  return (
    <svg
      className="zc-illustration"
      viewBox="0 0 640 360"
      role="img"
      aria-label={
        drawings.length
          ? "Diagram illustration; see the accompanying explanation"
          : "Numbered map of diagram notes"
      }
    >
      <defs>
        <marker
          id={arrowId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" className="zc-arrow-head" />
        </marker>
      </defs>
      {drawings.length ? (
        drawings
      ) : (
        <>
          <polyline className="zc-map-line" points={nodes.map((node) => `${node.x},${node.y}`).join(" ")} />
          {nodes.map(({ x, y }, index) => (
            <g key={index} className={index === slot ? "zc-map-node zc-map-current" : "zc-map-node"}>
              <circle cx={x} cy={y} r="28" />
              <text x={x} y={y} textAnchor="middle" dominantBaseline="central">
                {active - slot + index + 1}
              </text>
            </g>
          ))}
        </>
      )}
    </svg>
  );
}

function itemsToFallbackSketch(turn: CanvasResult): CanvasSketch {
  const palette: Array<"gold" | "sky" | "emerald" | "coral" | "ink"> = ["gold", "sky", "emerald", "coral", "ink"];
  const isCompare = turn.kind === "compare";
  const nodes = turn.items.slice(0, 8).map((item, idx) => ({
    id: `n${idx + 1}`,
    label: item.label.slice(0, 34),
    sublabel: item.date?.slice(0, 26),
    shape: (idx === 0 ? "pill" : "rect") as "pill" | "rect",
    tone: palette[idx % palette.length],
    layer: isCompare ? 0 : idx,
    note: item.detail,
  }));
  const edges = isCompare
    ? []
    : nodes.slice(0, -1).map((node, idx) => ({
        from: node.id,
        to: nodes[idx + 1]!.id,
        tone: "gold" as const,
      }));
  return {
    direction: isCompare ? "TB" : "LR",
    nodes,
    edges,
  };
}

function Visual({ turn }: { turn: CanvasResult; sourceId: string }) {
  const { items, kind, shapes, mermaid, sketch, chart, look, title } = turn;
  const formatName = kind === "text" ? "Explanation" : FORMATS[kind];

  if (kind === "mermaid" && mermaid) {
    return (
      <VisualCanvasStage
        mode="mermaid"
        label={formatName}
        mermaid={mermaid}
        sketch={sketch || (items.length ? itemsToFallbackSketch(turn) : undefined)}
        defaultLook={look || "handDrawn"}
        title={title}
      />
    );
  }

  if (kind === "sketch" && sketch && sketch.nodes.length > 0) {
    return (
      <VisualCanvasStage
        mode="sketch"
        label={formatName}
        sketch={sketch}
        defaultLook={look || "handDrawn"}
        title={title}
      />
    );
  }

  if (kind === "chart" && chart && chart.series.length > 0) {
    return <VisualCanvasStage mode="chart" label={formatName} chart={chart} title={title} />;
  }

  // Upgrade legacy flow / timeline / compare into an Excalidraw-style visual diagram instead of text cards.
  if ((kind === "flow" || kind === "timeline" || kind === "compare") && items.length > 0) {
    return (
      <VisualCanvasStage
        mode="sketch"
        label={formatName}
        sketch={itemsToFallbackSketch(turn)}
        defaultLook="handDrawn"
        title={title}
      />
    );
  }

  // Legacy SVG shapes fallback (for older local runtimes)
  if (kind === "illustration" && (shapes.length > 0 || items.length > 0)) {
    return (
      <div className="zc-visual zc-visual-modern zc-visual-illustration">
        <div className="zc-stage-viewport">
          <div className="zc-stage-inner">
            <Illustration shapes={shapes} count={items.length} active={0} />
          </div>
        </div>
      </div>
    );
  }

  return null;
}

function Prompt({
  mode,
  prompt,
  history,
  onApply,
  onClose,
  onPick,
}: {
  mode: "local" | "hosted";
  prompt: CanvasPromptState;
  history: CanvasResult[];
  onApply: (prompt: CanvasPromptState, result: CanvasResult) => void;
  onClose: () => void;
  onPick?: () => void;
}) {
  const endpoint = mode === "hosted" ? HOSTED_ENDPOINT : LOCAL_ENDPOINT;
  const controller = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const codeInput = useRef<HTMLInputElement | null>(null);
  const [question, setQuestion] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [pending, setPending] = useState<"" | "status" | "connect" | "complete" | "disconnect" | "ask">("status");
  const [error, setError] = useState("");
  const [clampedTop, setClampedTop] = useState<number>(prompt.y);
  const [renderAbove, setRenderAbove] = useState<boolean>(prompt.above);
  const connected = auth?.state === "authenticated";
  const providerName =
    (auth?.provider ?? (mode === "hosted" ? "claude" : "chatgpt")) === "claude" ? "Claude" : "ChatGPT";

  // Keep the floating popover inside the visible viewport (below the sticky header and above the bottom edge).
  useLayoutEffect(() => {
    const el = formRef.current;
    if (!el) return;
    const headerHeight = document.querySelector("header")?.getBoundingClientRect().height ?? 64;
    const minTop = window.scrollY + headerHeight + 12;
    const height = el.offsetHeight;
    const maxTop = Math.max(minTop, window.scrollY + window.innerHeight - height - 16);
    if (prompt.above) {
      const topWhenAbove = prompt.y - height;
      if (topWhenAbove >= minTop && prompt.y <= window.scrollY + window.innerHeight - 16) {
        setRenderAbove(true);
        setClampedTop(prompt.y);
      } else {
        setRenderAbove(false);
        setClampedTop(Math.max(minTop, Math.min(prompt.y + 24, maxTop)));
      }
    } else {
      setRenderAbove(false);
      setClampedTop(Math.max(minTop, Math.min(prompt.y, maxTop)));
    }
  }, [auth?.state, error, pending, prompt.above, prompt.y]);

  useLayoutEffect(() => {
    const cssHighlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const HighlightCtor = (window as unknown as { Highlight?: new (range: Range) => unknown }).Highlight;
    if (!prompt.range || !cssHighlights || !HighlightCtor) return;
    cssHighlights.set("canvas-selection", new HighlightCtor(prompt.range));
    return () => {
      cssHighlights.delete("canvas-selection");
    };
  }, [prompt.range]);

  useEffect(() => {
    const session = new AbortController();
    controller.current = session;
    canvasRequest<Record<string, unknown>>(endpoint, "status", session.signal)
      .then((data) => {
        if (!session.signal.aborted) {
          const next = normalizeAuth(data, mode);
          setAuth(next);
          if (next.state === "authenticated") {
            window.requestAnimationFrame(() => input.current?.focus());
          }
        }
      })
      .catch((err: Error) => {
        if (!session.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!session.signal.aborted) setPending("");
      });
    return () => session.abort();
  }, [endpoint, mode]);

  // Focus the paste-code field automatically when the user returns from the Claude OAuth tab.
  useEffect(() => {
    if (auth?.state !== "pending") return;
    function onFocus() {
      codeInput.current?.focus();
    }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [auth?.state]);

  async function connect() {
    if (pending || !controller.current) return;
    const signal = controller.current.signal;
    setPending("connect");
    setError("");
    setAuthCode("");
    try {
      const raw = await canvasRequest<Record<string, unknown>>(endpoint, "connect", signal, {});
      if (!signal.aborted) {
        const next = normalizeAuth(raw, mode);
        setAuth(next);
        if (next.state === "authenticated") window.requestAnimationFrame(() => input.current?.focus());
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : `Could not connect ${providerName}.`);
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  async function completeClaudeLogin() {
    const trimmed = authCode.trim();
    if (!trimmed || pending || !controller.current) return;
    const signal = controller.current.signal;
    setPending("complete");
    setError("");
    try {
      const raw = await canvasRequest<Record<string, unknown>>(endpoint, "complete", signal, {
        code: trimmed,
      });
      if (!signal.aborted) {
        const next = normalizeAuth(raw, mode);
        setAuth(next);
        setAuthCode("");
        if (next.state === "authenticated") window.requestAnimationFrame(() => input.current?.focus());
      }
    } catch (err) {
      if (!signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not verify Claude sign-in code.");
      }
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  async function disconnect() {
    if (pending || !controller.current) return;
    const signal = controller.current.signal;
    setPending("disconnect");
    setError("");
    setAuthCode("");
    try {
      const raw = await canvasRequest<Record<string, unknown>>(endpoint, "disconnect", signal, {});
      if (!signal.aborted) setAuth(normalizeAuth(raw, mode));
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : `Could not disconnect ${providerName}.`);
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  async function submitQuestion(rawValue: string) {
    const value = rawValue.trim();
    if (!value || !connected || pending || !controller.current) return;
    const signal = controller.current.signal;
    setQuestion(value);
    setPending("ask");
    setError("");
    try {
      const data = await canvasRequest<Omit<CanvasResult, "id" | "question">>(endpoint, "ask", signal, {
        question: value,
        selection: prompt.text,
        page: prompt.page,
        context: prompt.context,
        links: prompt.links || [],
        history: history.slice(-3),
      });
      if (!signal.aborted) {
        onApply(prompt, { ...data, question: value, id: crypto.randomUUID() });
      }
    } catch (err) {
      if (!signal.aborted) {
        if (err instanceof CanvasRequestError && err.status === 401) {
          setAuth({ state: "signed_out", provider: mode === "hosted" ? "claude" : "chatgpt" });
        }
        setError(err instanceof Error ? err.message : "Nanocode request failed.");
      }
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitQuestion(question);
  }

  const showConnect = !pending && (auth?.state === "signed_out" || auth?.state === "expired");
  const showClaudeOAuth = !pending && auth?.state === "pending" && Boolean(auth.authorization_url);
  const suggestions = prompt.text ? SELECTION_PROMPTS : PAGE_PROMPTS;

  return (
    <form
      ref={formRef}
      className="zc-prompt"
      data-zc-ui="1"
      role="dialog"
      aria-label="Nanocode Canvas"
      data-above={renderAbove || undefined}
      style={{ ["--zc-x" as string]: `${prompt.x}px`, top: clampedTop }}
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="zc-prompt-head">
        <div className="zc-prompt-brand">
          <span className="zc-spark" aria-hidden="true">
            ✦
          </span>
          <span className="zc-prompt-title">Nanocode Canvas</span>
          {connected ? (
            <span className="zc-status-pill zc-status-connected">
              <span className="zc-conn-dot" aria-hidden="true" />
              {providerName}
            </span>
          ) : pending === "status" ? (
            <span className="zc-status-pill">Checking…</span>
          ) : (
            <span className="zc-status-pill">{providerName}</span>
          )}
        </div>
        <div className="zc-prompt-head-actions">
          {!pending && connected ? (
            <button type="button" className="zc-ghost-btn" onClick={disconnect}>
              Disconnect
            </button>
          ) : null}
          <button
            type="button"
            className="zc-icon-close"
            aria-label={pending === "ask" ? "Cancel request" : "Close Nanocode canvas"}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      {prompt.text ? (
        <div className="zc-prompt-quote">
          <span className="zc-quote-eyebrow">Selected passage</span>
          <p>“{prompt.text}”</p>
        </div>
      ) : null}

      {pending === "ask" ? (
        <div className="zc-loading" role="status" aria-live="polite">
          <div className="zc-loading-row">
            <span className="zc-loading-spark" aria-hidden="true">
              ✦
            </span>
            <div className="zc-loading-copy">
              <strong>Adapting this page with {providerName}…</strong>
              <span>Building an interactive visual from the ZIP context</span>
            </div>
            <button type="button" className="zc-ghost-btn" onClick={onClose}>
              Cancel
            </button>
          </div>
          <div className="zc-loading-bar" aria-hidden="true">
            <span />
          </div>
        </div>
      ) : null}

      {connected && pending !== "ask" ? (
        <div className="zc-composer">
          <div className="zc-prompt-row">
            <input
              autoFocus
              ref={input}
              aria-label="Ask Nanocode to adapt this page"
              placeholder={
                prompt.text
                  ? "Ask to visualize, compare, or explain this passage…"
                  : "Ask anything about this ZIP to adapt the page…"
              }
              maxLength={1400}
              value={question}
              disabled={Boolean(pending)}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button type="submit" className="zc-btn-primary" disabled={!!pending || !question.trim()}>
              Ask →
            </button>
          </div>
          <div className="zc-suggestions" role="group" aria-label="Suggested canvas prompts">
            {suggestions.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className="zc-chip"
                disabled={Boolean(pending)}
                onClick={() => void submitQuestion(chip.query)}
              >
                {chip.label}
              </button>
            ))}
            {!prompt.target && onPick ? (
              <button type="button" className="zc-chip zc-chip-pick" onClick={onPick}>
                ⌖ Pick from page
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {showConnect ? (
        <div className="zc-auth-card">
          {auth?.state === "expired" ? (
            <p className="zc-auth-notice" role="status">
              Sign-in link expired — start a fresh one below.
            </p>
          ) : null}
          <p className="zc-auth-desc">
            Connect your {providerName} subscription to turn passages into live diagrams, flows, and comparisons directly in this page.
          </p>
          <div className="zc-auth-actions">
            <button type="button" className="zc-btn-primary" onClick={connect}>
              Connect {providerName} →
            </button>
            {!prompt.target && onPick ? (
              <button type="button" className="zc-btn-secondary" onClick={onPick}>
                ⌖ Pick from page
              </button>
            ) : null}
          </div>
          <p className="zc-auth-footnote">Sealed HttpOnly session cookie · disconnect anytime</p>
        </div>
      ) : null}

      {showClaudeOAuth && auth?.state === "pending" ? (
        <div className="zc-oauth-card">
          <div className="zc-oauth-step">
            <span className="zc-step-num" aria-hidden="true">
              1
            </span>
            <div className="zc-oauth-step-body">
              <a
                href={auth.authorization_url}
                target="_blank"
                rel="noopener noreferrer"
                className="zc-btn-primary zc-oauth-link"
              >
                Open Claude to authorize ↗
              </a>
              <span className="zc-step-hint">Approve access in the Claude tab, then copy the code shown.</span>
            </div>
          </div>
          <div className="zc-oauth-step">
            <span className="zc-step-num" aria-hidden="true">
              2
            </span>
            <div className="zc-oauth-step-body">
              <div className="zc-oauth-row">
                <input
                  ref={codeInput}
                  type="text"
                  aria-label="Authorization code from Claude"
                  autoComplete="off"
                  placeholder="Paste code#state from Claude"
                  value={authCode}
                  onChange={(event) => setAuthCode(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void completeClaudeLogin();
                    }
                  }}
                />
                <button
                  type="button"
                  className="zc-btn-primary"
                  disabled={!authCode.trim()}
                  onClick={completeClaudeLogin}
                >
                  Connect
                </button>
              </div>
              <div className="zc-oauth-footer">
                <span className="zc-step-hint">Paste the full code including the # part</span>
                <button type="button" className="zc-ghost-btn" onClick={disconnect}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {pending && pending !== "ask" && pending !== "status" ? (
        <div className="zc-inline-status" role="status">
          <span className="zc-loading-spark" aria-hidden="true">
            ✦
          </span>
          <span>
            {pending === "connect"
              ? mode === "hosted"
                ? "Preparing Claude sign-in link…"
                : "Finish signing in in your browser…"
              : pending === "complete"
                ? "Verifying Claude authorization…"
                : `Disconnecting ${providerName}…`}
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="zc-error" role="alert">
          {error}
        </div>
      ) : null}
    </form>
  );
}

function PageChange({
  change,
  onRestore,
  onFollowUp,
}: {
  change: CanvasChangeState;
  onRestore: () => void;
  onFollowUp: (trigger: HTMLElement) => void;
}) {
  const { result, prompt } = change;
  const { kind, title, answer, sources, layout } = result;
  const id = useId();
  const heading = useRef<HTMLHeadingElement | null>(null);
  const page = layout === "page";
  const Title = page ? "h1" : "h2";
  const target = prompt.target?.closest<HTMLElement>("ul, ol, table, pre, svg") || prompt.target;
  const [slot] = useState<HTMLDivElement | null>(() =>
    !page && target?.isConnected ? document.createElement("div") : null,
  );

  useLayoutEffect(() => {
    if (!slot || !target) return;
    target.after(slot);
    if (layout === "replace") target.setAttribute("data-canvas-replaced", "");
    return () => {
      target.removeAttribute("data-canvas-replaced");
      slot.remove();
    };
  }, [layout, slot, target]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest(".zc-result")?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);

  const formatLabel = kind === "text" ? "Explanation" : FORMATS[kind];

  const content = (
    <section className="zc-result" data-zc-ui="1" aria-labelledby={`${id}-title`}>
      <header className="zc-result-heading">
        <div className="zc-result-bar">
          <div className="zc-result-badges">
            <span className="zc-canvas-tag">✦ Nanocode Canvas</span>
            <span className="zc-format-tag">{formatLabel}</span>
          </div>
          <div className="zc-result-actions">
            <button type="button" className="zc-btn-accent" onClick={(event) => onFollowUp(event.currentTarget)}>
              ✦ Follow up
            </button>
            <button type="button" onClick={onRestore}>
              Restore original
            </button>
          </div>
        </div>
        <Title id={`${id}-title`} ref={heading} tabIndex={-1}>
          {title}
        </Title>
        {answer ? <p className={kind === "text" ? "zc-answer" : "zc-answer-caption"}>{answer}</p> : null}
      </header>
      <MetricsStrip metrics={result.metrics} />
      {kind !== "text" ? <Visual turn={result} sourceId={`${id}-source`} /> : null}
      {result.items.length > 0 || sources.length > 0 ? (
        <div className="zc-result-footer">
          {result.items.length > 0 ? (
            <details className="zc-source-notes">
              <summary>
                <span>Key notes</span>
                <span className="zc-source-count">{result.items.length}</span>
              </summary>
              <ol className="zc-notes-list">
                {result.items.map((item, idx) => (
                  <li key={idx}>
                    <strong>{item.label}</strong>
                    <span>
                      {" "}
                      — {item.detail}
                      <Citation item={item} sources={sources} sourceId={`${id}-source`} />
                    </span>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
          {sources.length > 0 ? (
            <details className="zc-source-notes">
              <summary>
                <span>Sources from zips.tools</span>
                <span className="zc-source-count">{sources.length}</span>
              </summary>
              <ol className="zc-sources">
                {sources.map((source, index) => {
                  const href = safeHref(source.href);
                  return (
                    <li key={index} id={`${id}-source-${index + 1}`} tabIndex={-1}>
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer">
                          {source.title}
                        </a>
                      ) : (
                        source.title
                      )}
                    </li>
                  );
                })}
              </ol>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );

  return slot ? createPortal(content, slot) : content;
}

export type LocalCanvasProps =
  | {
      mode: "local" | "hosted";
      prompt: CanvasPromptState;
      history: CanvasResult[];
      onApply: (prompt: CanvasPromptState, result: CanvasResult) => void;
      onClose: () => void;
      onPick?: () => void;
      change?: undefined;
    }
  | {
      change: CanvasChangeState;
      onRestore: () => void;
      onFollowUp: (trigger: HTMLElement) => void;
      prompt?: undefined;
    };

export default function LocalCanvas(props: LocalCanvasProps) {
  if (props.prompt) {
    return (
      <Prompt
        mode={props.mode}
        prompt={props.prompt}
        history={props.history}
        onApply={props.onApply}
        onClose={props.onClose}
        onPick={props.onPick}
      />
    );
  }
  return (
    <PageChange
      change={props.change}
      onRestore={props.onRestore}
      onFollowUp={props.onFollowUp}
    />
  );
}
