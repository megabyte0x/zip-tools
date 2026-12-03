"use client";

import { usePathname } from "next/navigation";
import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type { CanvasChangeState, CanvasPromptState, CanvasResult } from "./LocalCanvas";
import styles from "./CanvasSelection.module.css";

const LazyLocalCanvas =
  (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_LOCAL_CANVAS === "1") ||
  process.env.NEXT_PUBLIC_HOSTED_CANVAS === "1"
    ? lazy(() => import("./LocalCanvas"))
    : null;

const CHATGPT_URL = "https://chatgpt.com/?q=";
const DEFAULT_QUESTION = "Explain this passage clearly and how it fits into Zcash:";
const MAX_PASSAGE = 2400;

type SelectionQuote = {
  text: string;
  rect: DOMRect;
  target: HTMLElement | null;
  range: Range | null;
  x: number;
  y: number;
  below: boolean;
  label: string;
  secTitle: string | null;
  href: string;
};

type CanvasContextValue = {
  canvasEnabled: boolean;
  canvasPromptOpen: boolean;
  canvasPicking: boolean;
  revisedPage: boolean;
  toggleFromHeader: (trigger: HTMLElement) => void;
  cancelPicking: () => void;
  handleMainMouseUp: (event: ReactMouseEvent<HTMLElement>) => void;
  handlePickElement: (event: ReactMouseEvent<HTMLElement>) => void;
  renderMainCanvas: () => ReactNode;
};

const CanvasContext = createContext<CanvasContextValue>({
  canvasEnabled: false,
  canvasPromptOpen: false,
  canvasPicking: false,
  revisedPage: false,
  toggleFromHeader: () => {},
  cancelPicking: () => {},
  handleMainMouseUp: () => {},
  handlePickElement: () => {},
  renderMainCanvas: () => null,
});

export function useCanvas() {
  return useContext(CanvasContext);
}

function collectInternalLinks(node: HTMLElement | null): string[] {
  if (!node) return [];
  return [...node.querySelectorAll<HTMLAnchorElement>("a[href]")]
    .map((link) => {
      try {
        const u = new URL(link.href, window.location.origin);
        return u.origin === window.location.origin ? u.pathname : "";
      } catch {
        return "";
      }
    })
    .filter((path) => path && path !== "/");
}

function buildContext(
  main: HTMLElement | null,
  secTitle: string | null,
  target: HTMLElement | null,
): { context: string; links: string[] } {
  if (!main) return { context: "", links: [] };
  const container = target?.closest<HTMLElement>("article, section, [id]");
  const sectionScope = container && container !== main ? container : target?.parentElement ?? null;
  const heading = secTitle || sectionScope?.querySelector("h2, h3, h4")?.textContent?.trim() || null;
  const links = [...new Set([...collectInternalLinks(sectionScope), ...collectInternalLinks(main)])].slice(0, 10);
  const pageText = [...main.children]
    .filter((child) => !child.classList.contains("zc-result"))
    .map((child) => (child as HTMLElement).innerText || child.textContent || "")
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 6000);
  const title = main.querySelector("h1")?.textContent?.trim();
  const context = [
    title && `Page title: ${title}`,
    heading && `Current section: ${heading}`,
    sectionScope &&
      `Surrounding section:\n${(sectionScope.innerText || sectionScope.textContent || "").trim().slice(0, 1800)}`,
    pageText && `Page content:\n${pageText}`,
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 8000);
  return { context, links };
}

export function CanvasProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [canvasMode, setCanvasMode] = useState<null | "local" | "hosted">(null);
  const canvasEnabled = canvasMode !== null;
  const [quote, setQuote] = useState<SelectionQuote | null>(null);
  const [chatGptOpen, setChatGptOpen] = useState(false);
  const [chatGptQuestion, setChatGptQuestion] = useState("");
  const [promptCopied, setPromptCopied] = useState(false);
  const [canvasPrompt, setCanvasPrompt] = useState<CanvasPromptState | null>(null);
  const [canvasChange, setCanvasChange] = useState<CanvasChangeState | null>(null);
  const [canvasHistory, setCanvasHistory] = useState<CanvasResult[]>([]);
  const [canvasPicking, setCanvasPicking] = useState(false);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    if (
      process.env.NODE_ENV === "development" &&
      process.env.NEXT_PUBLIC_LOCAL_CANVAS === "1" &&
      window.location.hostname === "127.0.0.1"
    ) {
      setCanvasMode("local");
    } else if (process.env.NEXT_PUBLIC_HOSTED_CANVAS === "1") {
      setCanvasMode("hosted");
    } else {
      setCanvasMode(null);
    }
  }, []);

  useEffect(() => {
    setQuote(null);
    setChatGptOpen(false);
    setChatGptQuestion("");
    setCanvasPrompt(null);
    setCanvasChange(null);
    setCanvasHistory([]);
    setCanvasPicking(false);
  }, [pathname]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (canvasPicking) setCanvasPicking(false);
      else if (quote || chatGptOpen) {
        setQuote(null);
        setChatGptOpen(false);
      }
    }
    function onPointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-zc-ui="1"]')) return;
      if (quote || chatGptOpen) {
        setQuote(null);
        setChatGptOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [canvasPicking, chatGptOpen, quote]);

  const openCanvas = useCallback(
    (source: Partial<SelectionQuote> | null, trigger: HTMLElement) => {
      const main = document.getElementById("main-content");
      const pageUrl = new URL(source?.href || window.location.href);
      const rect = source?.rect || trigger.getBoundingClientRect();
      const headerHeight = document.querySelector("header")?.getBoundingClientRect().height ?? 64;
      const above = Boolean(source?.text) && rect.top > headerHeight + 360;
      const { context, links } = buildContext(main, source?.secTitle ?? null, source?.target ?? null);
      const nextPrompt: CanvasPromptState = {
        target: source?.target ?? null,
        text: source?.text ?? "",
        range: source?.range ?? null,
        page: pageUrl.pathname + pageUrl.hash,
        context,
        links,
        above,
        trigger,
        x: rect.left + rect.width / 2,
        y: window.scrollY + (above ? rect.top - 10 : Math.max(rect.bottom + 10, headerHeight + 10)),
      };
      setCanvasPrompt(nextPrompt);
      setCanvasPicking(false);
      setQuote(null);
      setChatGptOpen(false);
    },
    [],
  );

  const closeCanvasPrompt = useCallback(() => {
    setCanvasPrompt((current) => {
      const trigger = current?.trigger;
      const target = current?.target;
      window.requestAnimationFrame(() => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        else if (target?.isConnected) document.getElementById("main-content")?.focus({ preventScroll: true });
      });
      return null;
    });
  }, []);

  const cancelPicking = useCallback(() => {
    setCanvasPicking(false);
  }, []);

  const toggleFromHeader = useCallback(
    (trigger: HTMLElement) => {
      if (canvasPrompt) closeCanvasPrompt();
      else if (canvasPicking) setCanvasPicking(false);
      else openCanvas(quote, trigger);
    },
    [canvasPicking, canvasPrompt, closeCanvasPrompt, openCanvas, quote],
  );

  const applyCanvas = useCallback((prompt: CanvasPromptState, result: CanvasResult) => {
    setCanvasPrompt(null);
    setCanvasChange({ prompt, result });
    setCanvasHistory((prev) => [...prev.slice(-2), result]);
  }, []);

  const restoreCanvas = useCallback(() => {
    const target = canvasChange?.prompt.target;
    setCanvasChange(null);
    setCanvasPrompt(null);
    window.requestAnimationFrame(() => {
      if (target?.isConnected) {
        document.getElementById("main-content")?.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center", behavior: "instant" });
      }
    });
  }, [canvasChange]);

  const followUpCanvas = useCallback(
    (trigger: HTMLElement) => {
      if (!canvasChange) return;
      const rect = trigger.getBoundingClientRect();
      const headerHeight = document.querySelector("header")?.getBoundingClientRect().height ?? 64;
      setCanvasPrompt({
        ...canvasChange.prompt,
        range: null,
        trigger,
        above: false,
        x: rect.left + rect.width / 2,
        y: window.scrollY + Math.max(rect.bottom + 10, headerHeight + 10),
      });
    },
    [canvasChange],
  );

  const handleMainMouseUp = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const targetEl = event.target as HTMLElement | null;
      if (canvasPicking || canvasPrompt || targetEl?.closest('[data-zc-ui="1"]')) return;
      if (targetEl?.closest("input, textarea, select, button, a")) return;
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      if (!sel || !sel.rangeCount || !text || text.length < 4) return;
      const range = sel.getRangeAt(0);
      if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const main = event.currentTarget;
      let secId: string | null = null;
      let secTitle: string | null = null;
      main.querySelectorAll<HTMLElement>("h2[id], h3[id]").forEach((heading) => {
        if (heading.getBoundingClientRect().top <= rect.top + 4) {
          secId = heading.id;
          secTitle = heading.textContent?.trim() ?? null;
        }
      });

      const pageTitle = main.querySelector("h1")?.textContent?.trim() || document.title;
      const url = new URL(window.location.href);
      url.hash = secId ? `#${secId}` : "";

      const endEl =
        range.endContainer.nodeType === Node.ELEMENT_NODE
          ? (range.endContainer as HTMLElement)
          : range.endContainer.parentElement;
      const block =
        endEl?.closest<HTMLElement>("figure, table, pre, li") ||
        endEl?.closest<HTMLElement>("p, blockquote, h1, h2, h3, dd, section");

      const headerHeight = document.querySelector("header")?.getBoundingClientRect().height ?? 64;
      const below = rect.top < headerHeight + 56;
      const vw = window.innerWidth;
      const clampedX = Math.min(Math.max(rect.left + rect.width / 2, 130), vw - 130);

      setQuote({
        text,
        rect,
        target: block && block !== main ? block : null,
        range: canvasEnabled ? range.cloneRange() : null,
        x: clampedX,
        y: window.scrollY + (below ? rect.bottom + 8 : rect.top - 8),
        below,
        label: pageTitle,
        secTitle,
        href: url.href,
      });
      setChatGptOpen(false);
      setChatGptQuestion("");
      setPromptCopied(false);
    },
    [canvasEnabled, canvasPicking, canvasPrompt],
  );

  const handlePickElement = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!canvasPicking) return;
      event.preventDefault();
      event.stopPropagation();
      const rawTarget = event.target as HTMLElement;
      const element =
        rawTarget.closest<HTMLElement>(
          "figure, svg, img, table, pre, p, li, blockquote, h1, h2, h3, section, [aria-label]",
        ) || rawTarget;
      const target = element.closest<HTMLElement>("figure, table, pre, li") || element;
      const caption = target.querySelector("figcaption, title");
      const text = [
        element.getAttribute("aria-label") || element.getAttribute("alt"),
        caption?.textContent || target.textContent,
      ]
        .filter(Boolean)
        .join("\n")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_PASSAGE);

      const main = event.currentTarget;
      const heading = element.closest<HTMLElement>("[id]");
      const section =
        heading && heading !== main && main.contains(heading)
          ? heading
          : [...main.querySelectorAll<HTMLElement>("h2[id]")].findLast(
              (node) => Boolean(node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING),
            );
      const href = new URL(window.location.href);
      href.hash = section?.id ? `#${section.id}` : "";

      openCanvas(
        {
          text: text || `Page element: ${element.tagName.toLowerCase()}`,
          href: href.href,
          secTitle: section?.textContent?.trim() ?? null,
          target: target === main ? null : target,
          rect:
            target === main
              ? new DOMRect(event.clientX, event.clientY, 0, 0)
              : target.getBoundingClientRect(),
        },
        target,
      );
    },
    [canvasPicking, openCanvas],
  );

  function buildChatGptPrompt(): string {
    if (!quote) return "";
    const question = chatGptQuestion.trim() || DEFAULT_QUESTION;
    const passage =
      quote.text.length > MAX_PASSAGE ? `${quote.text.slice(0, MAX_PASSAGE - 1)}…` : quote.text;
    return [
      question,
      "",
      `Passage from ${quote.label}${quote.secTitle ? `, section “${quote.secTitle}”` : ""}:`,
      "```",
      passage,
      "```",
      "",
      `Source: ${quote.href}`,
    ].join("\n");
  }

  function openInChatGPT() {
    window.open(CHATGPT_URL + encodeURIComponent(buildChatGptPrompt()), "_blank", "noopener");
    setQuote(null);
    setChatGptOpen(false);
    setChatGptQuestion("");
  }

  function copyChatGptPrompt() {
    if (navigator.clipboard) void navigator.clipboard.writeText(buildChatGptPrompt());
    setPromptCopied(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setPromptCopied(false), 1600);
  }

  const revisedPage = canvasChange?.result.layout === "page";

  const renderMainCanvas = useCallback(() => {
    if (!canvasEnabled || !LazyLocalCanvas || !canvasChange) return null;
    return (
      <Suspense fallback={null}>
        <LazyLocalCanvas
          key={canvasChange.result.id}
          change={canvasChange}
          onRestore={restoreCanvas}
          onFollowUp={followUpCanvas}
        />
      </Suspense>
    );
  }, [canvasChange, canvasEnabled, followUpCanvas, restoreCanvas]);

  return (
    <CanvasContext.Provider
      value={{
        canvasEnabled,
        canvasPromptOpen: Boolean(canvasPrompt),
        canvasPicking,
        revisedPage,
        toggleFromHeader,
        cancelPicking,
        handleMainMouseUp,
        handlePickElement,
        renderMainCanvas,
      }}
    >
      {children}

      {quote && !chatGptOpen ? (
        <div
          data-zc-ui="1"
          className={`${styles.bar} ${quote.below ? styles.barBelow : ""}`}
          style={{ left: quote.x, top: quote.y }}
          role="toolbar"
          aria-label="Selection actions"
        >
          {canvasEnabled ? (
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.actionPrimary}`}
              onClick={(event) => openCanvas(quote, event.currentTarget)}
            >
              Ask canvas ✦
            </button>
          ) : null}
          <button
            type="button"
            className={canvasEnabled ? styles.actionBtn : `${styles.actionBtn} ${styles.actionPrimary}`}
            onClick={() => setChatGptOpen(true)}
          >
            Ask ChatGPT ↗
          </button>
        </div>
      ) : null}

      {quote && chatGptOpen ? (
        <div
          data-zc-ui="1"
          className={`${styles.popover} ${quote.below ? styles.popoverBelow : ""}`}
          style={{
            left: Math.min(Math.max(quote.x, 205), Math.max(window.innerWidth - 205, 205)),
            top: quote.y,
          }}
          role="dialog"
          aria-label="Ask ChatGPT about this passage"
        >
          <div className={styles.popoverHeader}>
            <span className={styles.popoverTitle}>Ask ChatGPT about this passage</span>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="Close"
              onClick={() => {
                setQuote(null);
                setChatGptOpen(false);
              }}
            >
              ×
            </button>
          </div>
          <p className={styles.quote}>“{quote.text}”</p>
          <input
            autoFocus
            className={styles.input}
            value={chatGptQuestion}
            placeholder="What do you want to know?"
            onChange={(event) => setChatGptQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") openInChatGPT();
              if (event.key === "Escape") {
                setQuote(null);
                setChatGptOpen(false);
              }
            }}
          />
          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.actionPrimary}`}
              onClick={openInChatGPT}
            >
              Open in ChatGPT ↗
            </button>
            <button type="button" className={styles.secondaryBtn} onClick={copyChatGptPrompt}>
              {promptCopied ? "Copied" : "Copy prompt"}
            </button>
          </div>
          <p className={styles.note}>
            Opens ChatGPT in a new tab with this passage and its source link on your own plan.
          </p>
        </div>
      ) : null}

      {canvasEnabled && LazyLocalCanvas && canvasPrompt ? (
        <Suspense fallback={null}>
          <LazyLocalCanvas
            mode={canvasMode}
            prompt={canvasPrompt}
            history={canvasHistory}
            onApply={applyCanvas}
            onClose={closeCanvasPrompt}
            onPick={
              revisedPage
                ? undefined
                : () => {
                    setCanvasPrompt(null);
                    setCanvasPicking(true);
                  }
            }
          />
        </Suspense>
      ) : null}
    </CanvasContext.Provider>
  );
}
