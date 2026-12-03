"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import rough from "roughjs";

export type CanvasMetric = {
  label: string;
  value: string;
  before?: string;
  delta?: string;
  tone?: "gold" | "emerald" | "coral" | "muted";
};

export type SketchNode = {
  id: string;
  label: string;
  sublabel?: string;
  shape?: "rect" | "diamond" | "ellipse" | "pill";
  tone?: "gold" | "ink" | "emerald" | "coral" | "sky";
  layer?: number;
  note?: string;
};

export type SketchEdge = {
  from: string;
  to: string;
  label?: string;
  style?: "solid" | "dashed";
  tone?: "gold" | "ink" | "coral";
};

export type SketchGroup = {
  id: string;
  label: string;
  tone?: "gold" | "ink" | "emerald" | "coral" | "sky";
  nodeIds: string[];
};

export type CanvasSketch = {
  direction?: "LR" | "TB";
  nodes: SketchNode[];
  edges: SketchEdge[];
  groups?: SketchGroup[];
};

export type ChartSeries = {
  name: string;
  tone?: "gold" | "sky" | "emerald" | "coral" | "muted";
  values: number[];
};

export type CanvasChart = {
  type: "bar" | "grouped-bar" | "line";
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  categories: string[];
  series: ChartSeries[];
  callout?: string;
};

type ToneSpec = {
  stroke: string;
  fill: string;
  hachure: string;
  text: string;
  subtext: string;
  groupBg: string;
};

const TONES: Record<string, ToneSpec> = {
  gold: {
    stroke: "#d8b464",
    fill: "#231d11",
    hachure: "rgba(216, 180, 100, 0.22)",
    text: "#f8f3e6",
    subtext: "#d8b464",
    groupBg: "rgba(216, 180, 100, 0.06)",
  },
  ink: {
    stroke: "#8f8a7d",
    fill: "#1a1916",
    hachure: "rgba(244, 241, 232, 0.08)",
    text: "#f4f1e8",
    subtext: "#a9a495",
    groupBg: "rgba(244, 241, 232, 0.03)",
  },
  emerald: {
    stroke: "#4ade80",
    fill: "#112218",
    hachure: "rgba(74, 222, 128, 0.18)",
    text: "#ecfdf3",
    subtext: "#86efac",
    groupBg: "rgba(74, 222, 128, 0.05)",
  },
  coral: {
    stroke: "#f87171",
    fill: "#271415",
    hachure: "rgba(248, 113, 113, 0.2)",
    text: "#fef2f2",
    subtext: "#fca5a5",
    groupBg: "rgba(248, 113, 113, 0.05)",
  },
  sky: {
    stroke: "#60a5fa",
    fill: "#121c29",
    hachure: "rgba(96, 165, 250, 0.18)",
    text: "#eff6ff",
    subtext: "#93c5fd",
    groupBg: "rgba(96, 165, 250, 0.05)",
  },
  muted: {
    stroke: "#6f6b60",
    fill: "#161513",
    hachure: "rgba(160, 154, 140, 0.12)",
    text: "#d4d0c5",
    subtext: "#989284",
    groupBg: "rgba(160, 154, 140, 0.03)",
  },
};

function toneOf(tone?: string): ToneSpec {
  return (tone && TONES[tone]) || TONES.ink;
}

export function MetricsStrip({ metrics }: { metrics?: CanvasMetric[] }) {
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

// Sanitize minor Mermaid quoting issues so diagrams render cleanly on first pass.
function cleanMermaidSource(raw: string): string {
  let src = raw
    .trim()
    .replace(/^```(?:mermaid)?\s*\n?/i, "")
    .replace(/\n?```\s*$/, "")
    .trim();

  // Fix unquoted node labels containing parentheses, colons, or arrows inside [...]
  if (/^(?:flowchart|graph)\s/i.test(src)) {
    src = src.replace(/(\b[A-Za-z0-9_-]+)\[([^"\[\]\n]+)\]/g, (_m, id: string, inner: string) => {
      if (/[():<>/#&%]/.test(inner)) {
        const escaped = inner.replace(/"/g, "'").trim();
        return `${id}["${escaped}"]`;
      }
      return `${id}[${inner}]`;
    });
    src = src.replace(/(\b[A-Za-z0-9_-]+)\{([^"{}\n]+)\}/g, (_m, id: string, inner: string) => {
      if (/[():<>/#&%]/.test(inner)) {
        const escaped = inner.replace(/"/g, "'").trim();
        return `${id}{"${escaped}"}`;
      }
      return `${id}{${inner}}`;
    });
  }
  return src;
}

function parseSvgDimensions(svgText: string): { width: number; height: number; sanitized: string } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, "image/svg+xml");
  const svg = doc.querySelector("svg");
  if (!svg || doc.querySelector("parsererror")) {
    throw new Error("Invalid SVG output");
  }

  // Defensive strip of script elements or inline event attributes.
  for (const bad of svg.querySelectorAll("script, iframe, object, embed")) {
    bad.remove();
  }
  for (const el of svg.querySelectorAll("*")) {
    for (const attr of [...el.attributes]) {
      if (attr.name.toLowerCase().startsWith("on")) {
        el.removeAttribute(attr.name);
      }
    }
  }

  let width = 760;
  let height = 380;
  const vb = svg.getAttribute("viewBox");
  if (vb) {
    const parts = vb
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2]! > 0 && parts[3]! > 0) {
      width = parts[2]!;
      height = parts[3]!;
    }
  } else {
    const wAttr = parseFloat(svg.getAttribute("width") || "");
    const hAttr = parseFloat(svg.getAttribute("height") || "");
    if (Number.isFinite(wAttr) && wAttr > 0) width = wAttr;
    if (Number.isFinite(hAttr) && hAttr > 0) height = hAttr;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }

  // Remove Mermaid's max-width inline style so real scaling works cleanly at every zoom level.
  svg.removeAttribute("style");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

  return {
    width,
    height,
    sanitized: new XMLSerializer().serializeToString(svg),
  };
}

let mermaidCounter = 0;

function MermaidViewport({
  code,
  look,
  zoom,
  containerWidth,
  fallbackSketch,
}: {
  code: string;
  look: "handDrawn" | "classic";
  zoom: number;
  containerWidth: number;
  fallbackSketch?: CanvasSketch;
}) {
  const [rendered, setRendered] = useState<{ svg: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          look,
          handDrawnSeed: 7,
          theme: "base",
          fontFamily: '"IBM Plex Sans", system-ui, -apple-system, sans-serif',
          flowchart: {
            htmlLabels: true,
            curve: "basis",
            nodeSpacing: 42,
            rankSpacing: 52,
            padding: 15,
            useMaxWidth: false,
          },
          sequence: {
            useMaxWidth: false,
            actorMargin: 48,
            boxMargin: 12,
            messageMargin: 34,
            mirrorActors: false,
          },
          themeVariables: {
            darkMode: true,
            background: "#121210",
            primaryColor: "#1d1b16",
            primaryTextColor: "#f5f2e9",
            primaryBorderColor: "#d8b464",
            secondaryColor: "#181d26",
            secondaryTextColor: "#f5f2e9",
            secondaryBorderColor: "#60a5fa",
            tertiaryColor: "#16221a",
            tertiaryTextColor: "#f5f2e9",
            tertiaryBorderColor: "#4ade80",
            lineColor: "#c4a35a",
            textColor: "#f5f2e9",
            mainBkg: "#1d1b16",
            nodeBorder: "#d8b464",
            clusterBkg: "rgba(216, 180, 100, 0.06)",
            clusterBorder: "#8c7440",
            edgeLabelBackground: "#151412",
            actorBkg: "#1e1b15",
            actorBorder: "#d8b464",
            actorTextColor: "#f5f2e9",
            actorLineColor: "#8f8a7d",
            signalColor: "#d8b464",
            signalTextColor: "#f5f2e9",
            labelBoxBkgColor: "#1b1915",
            labelBoxBorderColor: "#8c7440",
            labelTextColor: "#f5f2e9",
            noteBkgColor: "#251f13",
            noteBorderColor: "#d8b464",
            noteTextColor: "#f5f2e9",
            fontSize: "15px",
          },
        });

        const cleaned = cleanMermaidSource(code);
        const renderId = `zc-mmd-${++mermaidCounter}`;
        const { svg } = await mermaid.render(renderId, cleaned);
        if (cancelled) return;
        const parsed = parseSvgDimensions(svg);
        setRendered({ svg: parsed.sanitized, width: parsed.width, height: parsed.height });
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, look]);

  if (failed) {
    if (fallbackSketch && fallbackSketch.nodes.length > 0) {
      return (
        <SketchViewport
          sketch={fallbackSketch}
          look={look}
          zoom={zoom}
          containerWidth={containerWidth}
        />
      );
    }
    return (
      <div className="zc-diagram-fallback">
        <p className="zc-empty-msg">Could not render diagram syntax cleanly.</p>
      </div>
    );
  }

  if (!rendered) {
    return (
      <div className="zc-diagram-skeleton" role="status" aria-live="polite">
        <span className="zc-loading-spark" aria-hidden="true">
          ✦
        </span>
        <span>Rendering diagram…</span>
      </div>
    );
  }

  // Auto-fit cleanly to the visible stage at 100% zoom (keeping a legible minimum floor), then scale smoothly with zoom.
  const availW = Math.max(360, containerWidth - 36);
  const fitScale = Math.min(1, Math.max(0.62, availW / rendered.width));
  const baseWidth = Math.round(rendered.width * fitScale);
  const baseHeight = Math.round(rendered.height * fitScale);
  const scale = zoom / 100;
  const displayWidth = Math.round(baseWidth * scale);
  const displayHeight = Math.round(baseHeight * scale);

  return (
    <div
      className="zc-mermaid-canvas"
      style={{
        width: `${displayWidth}px`,
        height: `${displayHeight}px`,
        minWidth: `${displayWidth}px`,
      }}
      // Mermaid with securityLevel: "strict" + defensive DOMParser strip above
      dangerouslySetInnerHTML={{ __html: rendered.svg }}
    />
  );
}

// --- Excalidraw-style Rough.js Automatic Graph Renderer ---

function wrapLines(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

type PositionedNode = SketchNode & {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  titleLines: string[];
  subLines: string[];
};

type PositionedGroup = SketchGroup & {
  x: number;
  y: number;
  w: number;
  h: number;
};

function computeSketchLayout(sketch: CanvasSketch): {
  width: number;
  height: number;
  nodes: PositionedNode[];
  nodeMap: Map<string, PositionedNode>;
  groups: PositionedGroup[];
  direction: "LR" | "TB";
} {
  const direction: "LR" | "TB" = sketch.direction === "LR" ? "LR" : "TB";
  const rawNodes = sketch.nodes.slice(0, 16);
  const validIds = new Set(rawNodes.map((n) => n.id));
  const edges = (sketch.edges || []).filter((e) => validIds.has(e.from) && validIds.has(e.to) && e.from !== e.to);

  // Assign layers via explicit layer or longest-path topological rank
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of rawNodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    outgoing.get(e.from)!.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
  }

  const autoLayer = new Map<string, number>();
  const queue: string[] = [];
  for (const n of rawNodes) {
    if ((inDegree.get(n.id) || 0) === 0) {
      autoLayer.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (!queue.length && rawNodes.length) {
    autoLayer.set(rawNodes[0]!.id, 0);
    queue.push(rawNodes[0]!.id);
  }

  let guard = 0;
  while (queue.length && guard < 200) {
    guard++;
    const curr = queue.shift()!;
    const currRank = autoLayer.get(curr) ?? 0;
    for (const next of outgoing.get(curr) || []) {
      const candidate = currRank + 1;
      if (candidate > (autoLayer.get(next) ?? -1) && candidate <= rawNodes.length) {
        autoLayer.set(next, candidate);
        queue.push(next);
      }
    }
  }

  const hasExplicitLayers = rawNodes.some((n) => typeof n.layer === "number");
  const buckets = new Map<number, SketchNode[]>();
  for (const n of rawNodes) {
    const rank = hasExplicitLayers && typeof n.layer === "number" ? Math.max(0, Math.round(n.layer)) : (autoLayer.get(n.id) ?? 0);
    if (!buckets.has(rank)) buckets.set(rank, []);
    buckets.get(rank)!.push(n);
  }

  const sortedRanks = [...buckets.keys()].sort((a, b) => a - b);

  // Measure each node cleanly so text never clips or collides
  const measured = new Map<
    string,
    { w: number; h: number; titleLines: string[]; subLines: string[] }
  >();
  for (const n of rawNodes) {
    const isDiamond = n.shape === "diamond";
    const titleLines = wrapLines(n.label, isDiamond ? 15 : 20);
    const subLines = n.sublabel ? wrapLines(n.sublabel, isDiamond ? 18 : 26).slice(0, 2) : [];
    const maxTitleLen = Math.max(...titleLines.map((l) => l.length), 8);
    const maxSubLen = subLines.length ? Math.max(...subLines.map((l) => l.length)) : 0;
    const textW = Math.max(maxTitleLen * 8.6, maxSubLen * 7.1);
    const padX = isDiamond ? 66 : n.shape === "ellipse" ? 54 : 38;
    const w = Math.max(isDiamond ? 176 : 164, Math.min(256, Math.round(textW + padX)));
    const contentH = titleLines.length * 19 + (subLines.length ? subLines.length * 15 + 6 : 0);
    const padY = isDiamond ? 52 : n.shape === "ellipse" ? 36 : 28;
    const h = Math.max(isDiamond ? 104 : 68, Math.round(contentH + padY));
    measured.set(n.id, { w, h, titleLines, subLines });
  }

  const hasGroups = Boolean(sketch.groups?.length);
  const padOuter = 40;
  const primaryGap = direction === "LR" ? (hasGroups ? 104 : 88) : hasGroups ? 82 : 68;
  const secondaryGap = hasGroups ? 76 : direction === "LR" ? 48 : 54;

  // Compute span of each rank
  const rankSpans = sortedRanks.map((r) => {
    const list = buckets.get(r)!;
    const primarySize =
      direction === "LR"
        ? Math.max(...list.map((n) => measured.get(n.id)!.w))
        : Math.max(...list.map((n) => measured.get(n.id)!.h));
    const secondaryTotal =
      list.reduce((acc, n) => acc + (direction === "LR" ? measured.get(n.id)!.h : measured.get(n.id)!.w), 0) +
      Math.max(0, list.length - 1) * secondaryGap;
    return { rank: r, list, primarySize, secondaryTotal };
  });

  const maxSecondary = Math.max(...rankSpans.map((r) => r.secondaryTotal), 180);
  const nodes: PositionedNode[] = [];
  const nodeMap = new Map<string, PositionedNode>();

  let cursorPrimary = padOuter + (sketch.groups?.length ? 22 : 0);
  for (const span of rankSpans) {
    let cursorSecondary = padOuter + Math.round((maxSecondary - span.secondaryTotal) / 2);
    for (const n of span.list) {
      const m = measured.get(n.id)!;
      const x =
        direction === "LR"
          ? cursorPrimary + Math.round((span.primarySize - m.w) / 2)
          : cursorSecondary;
      const y =
        direction === "LR"
          ? cursorSecondary
          : cursorPrimary + Math.round((span.primarySize - m.h) / 2);
      const positioned: PositionedNode = {
        ...n,
        x,
        y,
        w: m.w,
        h: m.h,
        cx: x + m.w / 2,
        cy: y + m.h / 2,
        titleLines: m.titleLines,
        subLines: m.subLines,
      };
      nodes.push(positioned);
      nodeMap.set(n.id, positioned);
      cursorSecondary += (direction === "LR" ? m.h : m.w) + secondaryGap;
    }
    cursorPrimary += span.primarySize + primaryGap;
  }

  // Compute bounding frames for optional groups
  const groups: PositionedGroup[] = [];
  for (const g of (sketch.groups || []).slice(0, 6)) {
    const members = g.nodeIds.map((id) => nodeMap.get(id)).filter((n): n is PositionedNode => Boolean(n));
    if (!members.length) continue;
    const minX = Math.min(...members.map((m) => m.x)) - 18;
    const minY = Math.min(...members.map((m) => m.y)) - 30;
    const maxX = Math.max(...members.map((m) => m.x + m.w)) + 18;
    const maxY = Math.max(...members.map((m) => m.y + m.h)) + 16;
    groups.push({ ...g, x: minX, y: minY, w: maxX - minX, h: maxY - minY });
  }

  const allRight = Math.max(...nodes.map((n) => n.x + n.w), ...groups.map((g) => g.x + g.w), 520);
  const allBottom = Math.max(...nodes.map((n) => n.y + n.h), ...groups.map((g) => g.y + g.h), 260);
  const minLeft = Math.min(...nodes.map((n) => n.x), ...groups.map((g) => g.x), padOuter);
  const minTop = Math.min(...nodes.map((n) => n.y), ...groups.map((g) => g.y), padOuter);

  const shiftX = minLeft < 24 ? 24 - minLeft : 0;
  const shiftY = minTop < 24 ? 24 - minTop : 0;
  if (shiftX || shiftY) {
    for (const n of nodes) {
      n.x += shiftX;
      n.y += shiftY;
      n.cx += shiftX;
      n.cy += shiftY;
    }
    for (const g of groups) {
      g.x += shiftX;
      g.y += shiftY;
    }
  }

  return {
    width: Math.round(allRight + shiftX + padOuter),
    height: Math.round(allBottom + shiftY + padOuter),
    nodes,
    nodeMap,
    groups,
    direction,
  };
}

function edgeEndpoints(
  a: PositionedNode,
  b: PositionedNode,
  direction: "LR" | "TB",
): { x1: number; y1: number; x2: number; y2: number; qx: number; qy: number; lx: number; ly: number } {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;

  if (direction === "LR" && Math.abs(dx) >= Math.abs(dy) * 0.55) {
    const forward = dx >= 0;
    x1 = forward ? a.x + a.w + 3 : a.x - 3;
    y1 = a.cy;
    x2 = forward ? b.x - 5 : b.x + b.w + 5;
    y2 = b.cy;
  } else if (direction === "TB" && Math.abs(dy) >= Math.abs(dx) * 0.55) {
    const down = dy >= 0;
    x1 = a.cx;
    y1 = down ? a.y + a.h + 3 : a.y - 3;
    x2 = b.cx;
    y2 = down ? b.y - 5 : b.y + b.h + 5;
  } else if (Math.abs(dx) >= Math.abs(dy)) {
    const forward = dx >= 0;
    x1 = forward ? a.x + a.w + 3 : a.x - 3;
    y1 = a.cy;
    x2 = forward ? b.x - 5 : b.x + b.w + 5;
    y2 = b.cy;
  } else {
    const down = dy >= 0;
    x1 = a.cx;
    y1 = down ? a.y + a.h + 3 : a.y - 3;
    x2 = b.cx;
    y2 = down ? b.y - 5 : b.y + b.h + 5;
  }

  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dist = Math.hypot(x2 - x1, y2 - y1) || 1;
  // Subtle organic curve for back-edges or diagonal connections
  const isBack = (direction === "LR" && dx < -20) || (direction === "TB" && dy < -20);
  const curve = isBack ? Math.min(72, dist * 0.25) : Math.abs(dy) > 12 && Math.abs(dx) > 12 ? 16 : 0;
  const nx = -(y2 - y1) / dist;
  const ny = (x2 - x1) / dist;
  const qx = mx + nx * curve;
  const qy = my + ny * curve;

  // Quadratic midpoint at t=0.5
  const lx = 0.25 * x1 + 0.5 * qx + 0.25 * x2;
  const ly = 0.25 * y1 + 0.5 * qy + 0.25 * y2;
  return { x1, y1, x2, y2, qx, qy, lx, ly };
}

function SketchViewport({
  sketch,
  look,
  zoom,
  containerWidth,
}: {
  sketch: CanvasSketch;
  look: "handDrawn" | "classic";
  zoom: number;
  containerWidth: number;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const roughLayerRef = useRef<SVGGElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const layout = useMemo(() => computeSketchLayout(sketch), [sketch]);
  const edges = useMemo(
    () =>
      (sketch.edges || []).filter(
        (e) => layout.nodeMap.has(e.from) && layout.nodeMap.has(e.to) && e.from !== e.to,
      ),
    [sketch.edges, layout.nodeMap],
  );

  // Render hand-drawn Rough.js strokes onto the SVG layer
  useEffect(() => {
    const svg = svgRef.current;
    const layer = roughLayerRef.current;
    if (!svg || !layer) return;
    while (layer.firstChild) layer.removeChild(layer.firstChild);

    const rc = rough.svg(svg);
    const roughness = look === "handDrawn" ? 1.35 : 0;
    const bowing = look === "handDrawn" ? 1.15 : 0;

    // 1. Subsystem group frames (dashed)
    for (let i = 0; i < layout.groups.length; i++) {
      const g = layout.groups[i]!;
      const t = toneOf(g.tone || "gold");
      const frame = rc.rectangle(g.x, g.y, g.w, g.h, {
        seed: 100 + i,
        roughness: roughness * 0.8,
        bowing,
        stroke: t.stroke,
        strokeWidth: 1.25,
        strokeLineDash: [8, 6],
        fill: t.groupBg,
        fillStyle: "solid",
      });
      layer.appendChild(frame);
    }

    // 2. Edges + sketchy arrowheads
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i]!;
      const a = layout.nodeMap.get(e.from)!;
      const b = layout.nodeMap.get(e.to)!;
      const pts = edgeEndpoints(a, b, layout.direction);
      const t = toneOf(e.tone || "gold");
      const dimmed = selectedId && e.from !== selectedId && e.to !== selectedId;
      const stroke = dimmed ? "rgba(155, 148, 134, 0.25)" : t.stroke;
      const d = `M ${pts.x1} ${pts.y1} Q ${pts.qx} ${pts.qy} ${pts.x2} ${pts.y2}`;
      const pathNode = rc.path(d, {
        seed: 300 + i,
        roughness: roughness * 0.75,
        bowing: bowing * 0.8,
        stroke,
        strokeWidth: selectedId && !dimmed ? 2.4 : 1.75,
        strokeLineDash: e.style === "dashed" ? [6, 5] : undefined,
      });
      layer.appendChild(pathNode);

      // Arrowhead oriented along final tangent (qx,qy) -> (x2,y2)
      const angle = Math.atan2(pts.y2 - pts.qy, pts.x2 - pts.qx);
      const headLen = 10.5;
      const spread = 0.44;
      const ax1 = pts.x2 - headLen * Math.cos(angle - spread);
      const ay1 = pts.y2 - headLen * Math.sin(angle - spread);
      const ax2 = pts.x2 - headLen * Math.cos(angle + spread);
      const ay2 = pts.y2 - headLen * Math.sin(angle + spread);
      const head = rc.path(`M ${ax1} ${ay1} L ${pts.x2} ${pts.y2} L ${ax2} ${ay2}`, {
        seed: 500 + i,
        roughness: roughness * 0.45,
        stroke,
        strokeWidth: 1.9,
      });
      layer.appendChild(head);
    }

    // 3. Nodes (solid dark backing + sketchy hachure + border)
    for (let i = 0; i < layout.nodes.length; i++) {
      const n = layout.nodes[i]!;
      const t = toneOf(n.tone || (i === 0 ? "gold" : "ink"));
      const active = selectedId === n.id;
      const connected =
        !selectedId ||
        active ||
        edges.some((e) => (e.from === selectedId && e.to === n.id) || (e.to === selectedId && e.from === n.id));
      const opts = {
        seed: 700 + i,
        roughness,
        bowing,
        stroke: active ? "#f5d78e" : t.stroke,
        strokeWidth: active ? 2.6 : 1.7,
        fill: t.hachure,
        fillStyle: look === "handDrawn" ? ("hachure" as const) : ("solid" as const),
        hachureGap: 9,
        hachureAngle: -41,
        fillWeight: 0.9,
      };

      const gNode = document.createElementNS("http://www.w3.org/2000/svg", "g");
      if (!connected) gNode.setAttribute("opacity", "0.35");

      // Solid dark surface underneath hachure so text has crisp contrast
      if (n.shape === "diamond") {
        const pts: [number, number][] = [
          [n.cx, n.y],
          [n.x + n.w, n.cy],
          [n.cx, n.y + n.h],
          [n.x, n.cy],
        ];
        const back = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
        back.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
        back.setAttribute("fill", t.fill);
        gNode.appendChild(back);
        gNode.appendChild(rc.polygon(pts, opts));
      } else if (n.shape === "ellipse") {
        const back = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
        back.setAttribute("cx", String(n.cx));
        back.setAttribute("cy", String(n.cy));
        back.setAttribute("rx", String(n.w / 2));
        back.setAttribute("ry", String(n.h / 2));
        back.setAttribute("fill", t.fill);
        gNode.appendChild(back);
        gNode.appendChild(rc.ellipse(n.cx, n.cy, n.w, n.h, opts));
      } else {
        const r = n.shape === "pill" ? Math.min(28, n.h / 2) : 10;
        const back = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        back.setAttribute("x", String(n.x));
        back.setAttribute("y", String(n.y));
        back.setAttribute("width", String(n.w));
        back.setAttribute("height", String(n.h));
        back.setAttribute("rx", String(r));
        back.setAttribute("fill", t.fill);
        gNode.appendChild(back);
        if (n.shape === "pill") {
          const pillPath = [
            `M ${n.x + r} ${n.y}`,
            `H ${n.x + n.w - r}`,
            `A ${r} ${r} 0 0 1 ${n.x + n.w - r} ${n.y + n.h}`,
            `H ${n.x + r}`,
            `A ${r} ${r} 0 0 1 ${n.x + r} ${n.y}`,
            "Z",
          ].join(" ");
          gNode.appendChild(rc.path(pillPath, opts));
        } else {
          gNode.appendChild(rc.rectangle(n.x, n.y, n.w, n.h, opts));
        }
      }
      layer.appendChild(gNode);
    }
  }, [layout, edges, look, selectedId]);

  const selectedNode = selectedId ? layout.nodeMap.get(selectedId) : null;
  const availW = Math.max(360, containerWidth - 36);
  const fitScale = Math.min(1, Math.max(0.64, availW / layout.width));
  const scale = zoom / 100;
  const displayWidth = Math.round(layout.width * fitScale * scale);
  const displayHeight = Math.round(layout.height * fitScale * scale);

  return (
    <div className="zc-sketch-wrap">
      <svg
        ref={svgRef}
        className="zc-sketch-svg"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ width: `${displayWidth}px`, height: `${displayHeight}px`, minWidth: `${displayWidth}px` }}
        role="img"
        aria-label="Interactive hand-drawn diagram"
        onClick={(e) => {
          if (e.target === svgRef.current) setSelectedId(null);
        }}
      >
        <g ref={roughLayerRef} />

        {/* Group titles */}
        {layout.groups.map((g) => {
          const t = toneOf(g.tone || "gold");
          return (
            <text
              key={g.id}
              x={g.x + 12}
              y={g.y + 18}
              className="zc-sketch-group-label"
              fill={t.subtext}
            >
              {g.label}
            </text>
          );
        })}

        {/* Edge labels with crisp dark pill backing */}
        {edges.map((e, idx) => {
          if (!e.label) return null;
          const a = layout.nodeMap.get(e.from)!;
          const b = layout.nodeMap.get(e.to)!;
          const pts = edgeEndpoints(a, b, layout.direction);
          const labelW = Math.max(44, e.label.length * 7.2 + 16);
          const dimmed = selectedId && e.from !== selectedId && e.to !== selectedId;
          return (
            <g key={`el-${idx}`} opacity={dimmed ? 0.3 : 1}>
              <rect
                x={pts.lx - labelW / 2}
                y={pts.ly - 12}
                width={labelW}
                height={22}
                rx={6}
                fill="#141310"
                stroke="rgba(216, 180, 100, 0.32)"
                strokeWidth={1}
              />
              <text
                x={pts.lx}
                y={pts.ly + 0.5}
                textAnchor="middle"
                dominantBaseline="central"
                className="zc-sketch-edge-label"
              >
                {e.label}
              </text>
            </g>
          );
        })}

        {/* Interactive node text + click targets */}
        {layout.nodes.map((n, idx) => {
          const t = toneOf(n.tone || (idx === 0 ? "gold" : "ink"));
          const totalTextH = n.titleLines.length * 19 + (n.subLines.length ? n.subLines.length * 15 + 5 : 0);
          const startY = n.cy - totalTextH / 2 + 10;
          const connected =
            !selectedId ||
            selectedId === n.id ||
            edges.some((e) => (e.from === selectedId && e.to === n.id) || (e.to === selectedId && e.from === n.id));
          return (
            <g
              key={n.id}
              className="zc-sketch-node-hit"
              opacity={connected ? 1 : 0.35}
              onClick={() => setSelectedId((curr) => (curr === n.id ? null : n.id))}
            >
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                fill="transparent"
                rx={8}
              />
              {n.titleLines.map((line, li) => (
                <text
                  key={`t-${li}`}
                  x={n.cx}
                  y={startY + li * 19}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={`zc-sketch-node-title ${look === "handDrawn" ? "is-hand" : ""}`}
                  fill={t.text}
                >
                  {line}
                </text>
              ))}
              {n.subLines.map((line, si) => (
                <text
                  key={`s-${si}`}
                  x={n.cx}
                  y={startY + n.titleLines.length * 19 + 4 + si * 15}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="zc-sketch-node-sub"
                  fill={t.subtext}
                >
                  {line}
                </text>
              ))}
            </g>
          );
        })}
      </svg>

      {selectedNode?.note ? (
        <div className="zc-sketch-inspector" role="status">
          <strong>{selectedNode.label}:</strong> <span>{selectedNode.note}</span>
          <button type="button" onClick={() => setSelectedId(null)} aria-label="Dismiss node note">
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}

// --- Interactive Quantitative SVG Chart Renderer ---

const SERIES_PALETTE = ["gold", "sky", "emerald", "coral", "muted"] as const;

function formatChartVal(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  let num: string;
  if (abs === 0) {
    num = "0";
  } else if (Number.isInteger(value)) {
    num = String(value);
  } else if (abs >= 100) {
    num = String(Number(value.toFixed(1)));
  } else if (abs >= 1) {
    num = String(Number(value.toFixed(2)));
  } else if (abs >= 0.0001) {
    num = Number(value.toPrecision(3)).toFixed(6).replace(/\.?0+$/, "");
  } else {
    num = value.toExponential(1);
  }
  return unit ? `${num}${unit.startsWith("%") || unit.length <= 2 ? unit : ` ${unit}`}` : num;
}

function ChartViewport({
  chart,
  zoom,
  containerWidth,
}: {
  chart: CanvasChart;
  zoom: number;
  containerWidth: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();
  const categories = chart.categories.slice(0, 10);
  const series = chart.series.slice(0, 4);
  if (!categories.length || !series.length) {
    return <p className="zc-empty-msg">No chart data available.</p>;
  }

  const allValues = series.flatMap((s) => s.values.slice(0, categories.length)).filter((v) => Number.isFinite(v));
  const maxRaw = Math.max(...allValues, 0);
  const minRaw = Math.min(...allValues, 0);
  const yMin = minRaw < 0 ? minRaw * 1.1 : 0;
  const yMax = maxRaw > 0 ? maxRaw * 1.18 : 1;
  const range = yMax - yMin || 1;

  const padL = 78;
  const padR = 26;
  const padT = 36;
  const padB = 54;
  const minSlotNeeded = chart.type === "line" ? 72 : Math.max(76, series.length * 26 + 24);
  const W = Math.max(680, categories.length * minSlotNeeded + padL + padR);
  const H = 310;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yFor = (val: number) => padT + plotH - ((val - yMin) / range) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = yMin + t * range;
    return { val, y: yFor(val) };
  });

  const availW = Math.max(360, containerWidth - 36);
  const fitScale = Math.min(1, Math.max(0.68, availW / W));
  const scale = zoom / 100;
  const displayW = Math.round(W * fitScale * scale);
  const displayH = Math.round(H * fitScale * scale);
  const slotW = plotW / categories.length;

  return (
    <div className="zc-chart-wrap">
      <div className="zc-chart-meta">
        <div className="zc-chart-legend">
          {series.map((s, si) => {
            const t = toneOf(s.tone || SERIES_PALETTE[si % SERIES_PALETTE.length]);
            return (
              <span key={si} className="zc-legend-item">
                <span className="zc-legend-dot" style={{ background: t.stroke }} />
                {s.name}
              </span>
            );
          })}
        </div>
        {chart.callout ? <span className="zc-chart-callout">{chart.callout}</span> : null}
      </div>

      <svg
        className="zc-chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: `${displayW}px`, height: `${displayH}px`, minWidth: `${displayW}px` }}
        role="img"
        aria-label={chart.yLabel || "Data visualization chart"}
      >
        <defs>
          {series.map((s, si) => {
            const t = toneOf(s.tone || SERIES_PALETTE[si % SERIES_PALETTE.length]);
            return (
              <linearGradient key={si} id={`${gradId}-${si}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={t.stroke} stopOpacity="0.28" />
                <stop offset="100%" stopColor={t.stroke} stopOpacity="0.02" />
              </linearGradient>
            );
          })}
        </defs>

        {/* Gridlines + Y-axis labels */}
        {ticks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={padL}
              y1={tick.y}
              x2={W - padR}
              y2={tick.y}
              stroke={idx === 0 ? "rgba(244,241,232,0.22)" : "rgba(244,241,232,0.08)"}
              strokeDasharray={idx === 0 ? undefined : "4 4"}
            />
            <text x={padL - 10} y={tick.y} textAnchor="end" dominantBaseline="central" className="zc-chart-tick">
              {formatChartVal(tick.val, chart.unit)}
            </text>
          </g>
        ))}

        {/* Bar / Grouped Bar */}
        {chart.type !== "line" ? (
          categories.map((cat, ci) => {
            const groupW = Math.min(slotW * 0.76, series.length * 56 + 12);
            const barGap = series.length > 1 ? Math.min(8, Math.max(2, Math.floor(slotW * 0.06))) : 0;
            const barW = Math.max(6, (groupW - barGap * (series.length - 1)) / series.length);
            const groupX = padL + ci * slotW + (slotW - groupW) / 2;
            const baseY = yFor(0);
            const hovered = hoverIdx === ci;
            return (
              <g
                key={ci}
                className="zc-chart-col"
                onMouseEnter={() => setHoverIdx(ci)}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {hovered ? (
                  <rect
                    x={padL + ci * slotW + 4}
                    y={padT - 6}
                    width={slotW - 8}
                    height={plotH + 10}
                    rx={8}
                    fill="rgba(216, 180, 100, 0.06)"
                  />
                ) : null}
                {series.map((s, si) => {
                  const val = s.values[ci] ?? 0;
                  const topY = yFor(Math.max(val, 0));
                  const barH = Math.max(3, Math.abs(baseY - yFor(val)));
                  const bx = groupX + si * (barW + barGap);
                  const t = toneOf(s.tone || SERIES_PALETTE[si % SERIES_PALETTE.length]);
                  return (
                    <g key={si}>
                      <rect
                        x={bx}
                        y={topY}
                        width={barW}
                        height={barH}
                        rx={5}
                        fill={t.hachure}
                        stroke={t.stroke}
                        strokeWidth={hovered ? 2.4 : 1.7}
                      />
                      <text
                        x={bx + barW / 2}
                        y={topY - 9}
                        textAnchor="middle"
                        className="zc-chart-val"
                        fill={t.text}
                      >
                        {formatChartVal(val, chart.unit)}
                      </text>
                    </g>
                  );
                })}
                <text
                  x={padL + ci * slotW + slotW / 2}
                  y={H - padB + 22}
                  textAnchor="middle"
                  className="zc-chart-cat"
                >
                  {cat.slice(0, 22)}
                </text>
              </g>
            );
          })
        ) : (
          /* Line / Area Chart */
          <>
            {series.map((s, si) => {
              const t = toneOf(s.tone || SERIES_PALETTE[si % SERIES_PALETTE.length]);
              const pts = categories.map((_, ci) => ({
                x: padL + ci * slotW + slotW / 2,
                y: yFor(s.values[ci] ?? 0),
                val: s.values[ci] ?? 0,
              }));
              const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
              const areaD = `${lineD} L ${pts[pts.length - 1]!.x} ${yFor(yMin)} L ${pts[0]!.x} ${yFor(yMin)} Z`;
              return (
                <g key={si}>
                  <path d={areaD} fill={`url(#${gradId}-${si})`} />
                  <path d={lineD} fill="none" stroke={t.stroke} strokeWidth={2.5} strokeLinejoin="round" />
                  {pts.map((p, ci) => (
                    <g
                      key={ci}
                      onMouseEnter={() => setHoverIdx(ci)}
                      onMouseLeave={() => setHoverIdx(null)}
                    >
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={hoverIdx === ci ? 6.5 : 4.5}
                        fill="#141310"
                        stroke={t.stroke}
                        strokeWidth={2.4}
                      />
                      <text
                        x={p.x}
                        y={p.y - 12}
                        textAnchor="middle"
                        className="zc-chart-val"
                        fill={t.text}
                      >
                        {formatChartVal(p.val, chart.unit)}
                      </text>
                    </g>
                  ))}
                </g>
              );
            })}
            {categories.map((cat, ci) => (
              <text
                key={ci}
                x={padL + ci * slotW + slotW / 2}
                y={H - padB + 22}
                textAnchor="middle"
                className="zc-chart-cat"
              >
                {cat.slice(0, 20)}
              </text>
            ))}
          </>
        )}

        {chart.yLabel ? (
          <text
            x={16}
            y={padT + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90 16 ${padT + plotH / 2})`}
            className="zc-chart-axis"
          >
            {chart.yLabel}
          </text>
        ) : null}
      </svg>
    </div>
  );
}

// --- Unified Stage Frame with Real Zoom, Pan, Sketch/Clean Toggle, and Fullscreen ---

export function VisualCanvasStage({
  mode,
  label,
  mermaid,
  sketch,
  chart,
  defaultLook = "handDrawn",
  title,
}: {
  mode: "mermaid" | "sketch" | "chart";
  label: string;
  mermaid?: string;
  sketch?: CanvasSketch;
  chart?: CanvasChart;
  defaultLook?: "handDrawn" | "classic";
  title: string;
}) {
  const [look, setLook] = useState<"handDrawn" | "classic">(defaultLook);
  const [zoom, setZoom] = useState(100);
  const [expanded, setExpanded] = useState(false);
  const [stageWidth, setStageWidth] = useState(580);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!expanded) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setExpanded(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  function startDrag(e: React.MouseEvent<HTMLDivElement>) {
    const el = viewportRef.current;
    if (!el) return;
    if ((e.target as HTMLElement).closest("button, a")) return;
    dragRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    setDragging(true);
  }

  function moveDrag(e: React.MouseEvent<HTMLDivElement>) {
    const el = viewportRef.current;
    const start = dragRef.current;
    if (!el || !start) return;
    el.scrollLeft = start.left - (e.clientX - start.x);
    el.scrollTop = start.top - (e.clientY - start.y);
  }

  function endDrag() {
    dragRef.current = null;
    setDragging(false);
  }

  const content = (activeZoom: number, activeWidth: number) => {
    if (mode === "mermaid" && mermaid) {
      return (
        <MermaidViewport
          code={mermaid}
          look={look}
          zoom={activeZoom}
          containerWidth={activeWidth}
          fallbackSketch={sketch}
        />
      );
    }
    if (mode === "sketch" && sketch) {
      return <SketchViewport sketch={sketch} look={look} zoom={activeZoom} containerWidth={activeWidth} />;
    }
    if (mode === "chart" && chart) {
      return <ChartViewport chart={chart} zoom={activeZoom} containerWidth={activeWidth} />;
    }
    return null;
  };

  const renderToolbar = (inModal: boolean) => (
    <div className="zc-visual-bar">
      <div className="zc-bar-left">
        <span className="zc-label">{inModal ? title : label}</span>
        {mode !== "chart" ? (
          <div className="zc-look-toggle" role="group" aria-label="Diagram style">
            <button
              type="button"
              className={look === "handDrawn" ? "is-active" : undefined}
              onClick={() => setLook("handDrawn")}
            >
              Sketch
            </button>
            <button
              type="button"
              className={look === "classic" ? "is-active" : undefined}
              onClick={() => setLook("classic")}
            >
              Clean
            </button>
          </div>
        ) : null}
      </div>
      <div className="zc-bar-right">
        <div className="zc-controls" role="group" aria-label="Canvas zoom">
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom <= 75}
            onClick={() => setZoom((z) => Math.max(75, z - 25))}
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
            disabled={zoom >= 250}
            onClick={() => setZoom((z) => Math.min(250, z + 25))}
          >
            +
          </button>
        </div>
        <button
          type="button"
          className="zc-expand-btn"
          aria-label={inModal ? "Close fullscreen diagram" : "Expand diagram fullscreen"}
          onClick={() => setExpanded((v) => !v)}
        >
          {inModal ? "Close ×" : "⤢ Expand"}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <div className={`zc-visual zc-visual-modern zc-visual-${mode}`}>
        {renderToolbar(false)}
        <div
          ref={viewportRef}
          className={`zc-stage-viewport ${dragging ? "is-dragging" : ""}`}
          role="region"
          aria-label={`${label} (drag or scroll to pan)`}
          tabIndex={0}
          onMouseDown={startDrag}
          onMouseMove={moveDrag}
          onMouseUp={endDrag}
          onMouseLeave={endDrag}
        >
          <div className="zc-stage-inner">{content(zoom, stageWidth)}</div>
        </div>
      </div>

      {expanded && typeof document !== "undefined"
        ? createPortal(
            <div
              className="zc-fullscreen-backdrop"
              data-zc-ui="1"
              role="dialog"
              aria-modal="true"
              aria-label={title}
              onClick={(e) => {
                if (e.target === e.currentTarget) setExpanded(false);
              }}
            >
              <div className="zc-fullscreen-sheet">
                {renderToolbar(true)}
                <div className="zc-stage-viewport zc-stage-viewport-full">
                  <div className="zc-stage-inner">
                    {content(Math.max(zoom, 110), Math.min(window.innerWidth * 0.9, 1240))}
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
