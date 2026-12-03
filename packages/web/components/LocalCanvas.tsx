"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./LocalCanvas.css";

export type CanvasKind = "text" | "timeline" | "flow" | "compare" | "illustration";
export type CanvasLayout = "inline" | "replace" | "page";

export type CanvasItem = {
  label: string;
  detail: string;
  date?: string;
  citation?: number;
};

export type CanvasShape = {
  kind: "circle" | "rect" | "line";
  tone: "accent" | "ink" | "muted";
  x: number;
  y: number;
  r?: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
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
  above: boolean;
  trigger: HTMLElement | null;
  x: number;
  y: number;
};

export type CanvasChangeState = {
  prompt: CanvasPromptState;
  result: CanvasResult;
};

const FORMATS: Record<Exclude<CanvasKind, "text">, string> = {
  timeline: "Timeline",
  flow: "Process flow",
  compare: "Comparison",
  illustration: "Illustration",
};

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

async function canvasRequest<T>(
  endpoint: string,
  path: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<T> {
  const response = await fetch(endpoint + path, {
    signal,
    ...(body !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data.error === "string") {
    throw new Error(data?.error || `Canvas request failed (${response.status}).`);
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
          aria-label={`Source ${item.citation}`}
          onClick={(event) => {
            // Moving to a canvas citation should not mutate the site's route hash.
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
  const drawings = shapes.slice(0, 60).flatMap((shape, index) => {
    const { kind, x, y, x2, y2, r, width, height, tone } = shape || {};
    const inRange = (value: unknown, max: number): value is number =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
    if (!inRange(x, 640) || !inRange(y, 360)) return [];
    const color = tone === "accent" || tone === "muted" ? tone : "ink";
    const props = { className: `zc-shape-${color}`, strokeWidth: 2 };
    if (kind === "circle" && inRange(r, 320) && r > 0) {
      return <circle key={index} {...props} cx={x} cy={y} r={r} />;
    }
    if (kind === "rect" && inRange(width, 640) && inRange(height, 360) && width > 0 && height > 0) {
      return <rect key={index} {...props} x={x} y={y} width={width} height={height} rx={4} />;
    }
    if (kind === "line" && inRange(x2, 640) && inRange(y2, 360)) {
      return <line key={index} {...props} x1={x} y1={y} x2={x2} y2={y2} />;
    }
    return [];
  });

  if (!drawings.length && !count) return <p>No supported illustration shapes were returned.</p>;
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
          ? "Geometric illustration; see the accompanying explanation"
          : "Numbered map of illustration notes"
      }
    >
      {drawings.length ? (
        drawings
      ) : (
        <>
          <polyline className="zc-map-line" points={nodes.map((node) => `${node.x},${node.y}`).join(" ")} />
          {nodes.map(({ x, y }, index) => (
            <g key={index} className={index === slot ? "zc-map-current" : ""}>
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

function Visual({ turn, sourceId }: { turn: CanvasResult; sourceId: string }) {
  const { items, kind, sources, shapes } = turn;
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [playing, setPlaying] = useState(false);
  const viewport = useRef<HTMLDivElement | null>(null);
  const item = items[active];
  const last = items.length - 1;
  const illustration = kind === "illustration";
  const flow = kind === "flow";
  const compare = kind === "compare";
  const formatName = kind === "text" ? "Explanation" : FORMATS[kind];

  useEffect(() => {
    if (!playing) return;
    if (active >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      if (document.hidden || !viewport.current?.getClientRects().length) setPlaying(false);
      else setActive((current) => current + 1);
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [playing, active, last]);

  useEffect(() => {
    const area = viewport.current;
    const current = area?.querySelector<HTMLElement>("[aria-current]");
    if (!area || !current) return;
    const { left, right } = current.getBoundingClientRect();
    const bounds = area.getBoundingClientRect();
    if (left < bounds.left) area.scrollLeft += left - bounds.left - 10;
    else if (right > bounds.right) area.scrollLeft += right - bounds.right + 10;
  }, [active, zoom]);

  if (!items.length && (!illustration || !shapes.length)) return null;

  function select(index: number) {
    setPlaying(false);
    setActive(index);
  }

  return (
    <div className={`zc-visual zc-visual-${kind}`}>
      <div className="zc-visual-bar">
        <span className="zc-label">{formatName} · Scroll to explore</span>
        <div className="zc-controls" role="group" aria-label="Canvas zoom">
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom === 75}
            onClick={() => setZoom((z) => z - 25)}
          >
            −
          </button>
          <button
            type="button"
            aria-label={`Reset zoom, currently ${zoom}%`}
            onClick={() => setZoom(100)}
          >
            {zoom}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom === 200}
            onClick={() => setZoom((z) => z + 25)}
          >
            +
          </button>
        </div>
      </div>
      <div
        className="zc-viewport"
        role="region"
        aria-label={`${formatName} canvas (scroll to explore)`}
        tabIndex={0}
        ref={viewport}
      >
        <div className="zc-stage" style={{ ["--zc-zoom" as string]: `${zoom}%` }}>
          {illustration && <Illustration shapes={shapes} count={items.length} active={active} />}
          {!!items.length && (
            <ol className="zc-nodes" aria-label={illustration ? "Illustration notes" : formatName}>
              {items.map((node, index) => (
                <li key={index}>
                  {compare ? (
                    <div className="zc-card">
                      <span className="zc-label">{node.date || `Case ${index + 1}`}</span>
                      <h4>{node.label}</h4>
                      <p>
                        {node.detail}
                        <Citation item={node} sources={sources} sourceId={sourceId} />
                      </p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="zc-node"
                      aria-current={index === active ? "true" : undefined}
                      onClick={() => select(index)}
                    >
                      <span className="zc-label">
                        {flow
                          ? `Step ${index + 1}`
                          : illustration
                            ? `Note ${index + 1}`
                            : node.date || `Event ${index + 1}`}
                      </span>
                      <strong>{node.label}</strong>
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      {flow && (
        <div className="zc-flow-controls" role="group" aria-label="Flow playback">
          <button type="button" disabled={active === 0} onClick={() => select(active - 1)}>
            Previous step
          </button>
          <button
            type="button"
            disabled={last < 1}
            onClick={() => {
              if (!playing && active === last) setActive(0);
              setPlaying((p) => !p);
            }}
          >
            {playing ? "Pause" : active === last ? "Replay" : "Play"}
          </button>
          <button type="button" disabled={active === last} onClick={() => select(active + 1)}>
            Next step
          </button>
          <span className="zc-label">
            {active + 1} / {items.length}
          </span>
        </div>
      )}
      {item && !compare && (
        <div className="zc-detail" aria-live={playing ? "off" : "polite"} aria-atomic="true">
          <h4>{item.label}</h4>
          <p>
            {item.detail}
            <Citation item={item} sources={sources} sourceId={sourceId} />
          </p>
        </div>
      )}
    </div>
  );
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
  const input = useRef<HTMLInputElement | null>(null);
  const [question, setQuestion] = useState("");
  const [connected, setConnected] = useState<boolean | null>(null);
  const [pending, setPending] = useState<"" | "status" | "connect" | "disconnect" | "ask">("status");
  const [error, setError] = useState("");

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
    canvasRequest<{ connected: boolean }>(endpoint, "status", session.signal)
      .then((data) => {
        if (!session.signal.aborted) setConnected(data.connected);
      })
      .catch((err: Error) => {
        if (!session.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!session.signal.aborted) setPending("");
      });
    return () => session.abort();
  }, [endpoint]);

  async function connect() {
    if (pending || !controller.current) return;
    const signal = controller.current.signal;
    setPending("connect");
    setError("");
    try {
      const data = await canvasRequest<{ connected: boolean }>(endpoint, "connect", signal, {});
      if (!signal.aborted) {
        setConnected(data.connected);
        input.current?.focus();
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "Could not connect ChatGPT.");
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  async function disconnect() {
    if (pending || !controller.current) return;
    const signal = controller.current.signal;
    setPending("disconnect");
    setError("");
    try {
      const data = await canvasRequest<{ connected: boolean }>(endpoint, "disconnect", signal, {});
      if (!signal.aborted) setConnected(data.connected);
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "Could not disconnect ChatGPT.");
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  async function ask(event: React.FormEvent) {
    event.preventDefault();
    const value = question.trim();
    if (!value || !connected || pending || !controller.current) return;
    const signal = controller.current.signal;
    setPending("ask");
    setError("");
    try {
      const data = await canvasRequest<Omit<CanvasResult, "id" | "question">>(endpoint, "ask", signal, {
        question: value,
        selection: prompt.text,
        page: prompt.page,
        context: prompt.context,
        history: history.slice(-3),
      });
      if (!signal.aborted) {
        onApply(prompt, { ...data, question: value, id: crypto.randomUUID() });
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "Nanocode request failed.");
    } finally {
      if (!signal.aborted) setPending("");
    }
  }

  return (
    <form
      className="zc-prompt"
      data-zc-ui="1"
      role="dialog"
      aria-label="Ask Nanocode canvas"
      data-above={prompt.above || undefined}
      style={{ ["--zc-x" as string]: `${prompt.x}px`, top: prompt.y }}
      onSubmit={ask}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      {prompt.text ? <p className="zc-prompt-quote">“{prompt.text}”</p> : null}
      <div className="zc-prompt-row">
        <input
          autoFocus
          ref={input}
          aria-label="Ask Nanocode to adapt this page"
          placeholder="Ask Nanocode to explain or adapt this page…"
          maxLength={1400}
          value={question}
          readOnly={pending === "ask"}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button type="submit" disabled={!connected || !!pending || !question.trim()}>
          Send
        </button>
        <button
          type="button"
          aria-label={pending === "ask" ? "Cancel request" : "Close Nanocode canvas"}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="zc-prompt-meta">
        {pending ? (
          <span role="status">
            {pending === "ask"
              ? "Updating this page…"
              : pending === "connect"
                ? "Finish signing in with ChatGPT in your browser…"
                : pending === "disconnect"
                  ? "Disconnecting ChatGPT…"
                  : mode === "hosted"
                    ? "Checking preview canvas…"
                    : "Checking ChatGPT connection…"}
          </span>
        ) : null}
        {!pending && mode === "local" && connected === false ? (
          <button type="button" onClick={connect}>
            Sign in with ChatGPT
          </button>
        ) : null}
        {!pending && mode === "local" && connected === true ? (
          <>
            <span className="zc-conn-pill">
              <span className="zc-conn-dot" aria-hidden="true" />
              ChatGPT connected
            </span>
            <button type="button" className="zc-link-btn" onClick={disconnect}>
              Disconnect
            </button>
          </>
        ) : null}
        {!pending && mode === "hosted" && connected === true ? (
          <span className="zc-conn-pill">
            <span className="zc-conn-dot" aria-hidden="true" />
            Preview · Workers AI
          </span>
        ) : null}
        {!pending && !prompt.target && onPick ? (
          <button type="button" onClick={onPick}>
            Pick from page
          </button>
        ) : null}
        {error ? <span role="alert">{error}</span> : null}
      </div>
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
          <p className="zc-label">Nanocode Canvas · {formatLabel}</p>
          <div className="zc-result-actions">
            <button type="button" onClick={(event) => onFollowUp(event.currentTarget)}>
              Follow up
            </button>
            <button type="button" onClick={onRestore}>
              Restore original
            </button>
          </div>
        </div>
        <Title id={`${id}-title`} ref={heading} tabIndex={-1}>
          {title}
        </Title>
        <p className="zc-answer">{answer}</p>
      </header>
      {kind !== "text" ? <Visual turn={result} sourceId={`${id}-source`} /> : null}
      {!!sources.length ? (
        <details className="zc-source-notes">
          <summary>Sources from zips.tools ({sources.length})</summary>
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
