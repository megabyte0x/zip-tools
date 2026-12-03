"use client";

import { usePathname } from "next/navigation";
import { type ReactNode } from "react";
import styles from "../app/layout.module.css";
import { useCanvas } from "./CanvasProvider";

export function AppShell({
  children,
  footer,
}: {
  children: ReactNode;
  footer: ReactNode;
}) {
  const graph = usePathname() === "/graph";
  const {
    canvasPicking,
    revisedPage,
    cancelPicking,
    handleMainMouseUp,
    handlePickElement,
    renderMainCanvas,
  } = useCanvas();

  return (
    <>
      {canvasPicking ? (
        <div className="zc-pick-hint" data-zc-ui="1" role="status">
          <span className="zc-pick-hint-dot" aria-hidden="true" />
          <span>Click any paragraph, heading, table, or code block to adapt it in place.</span>
          <button type="button" className="zc-pick-cancel" onClick={cancelPicking}>
            Cancel <kbd>Esc</kbd>
          </button>
        </div>
      ) : null}
      <main
        id="main-content"
        data-canvas-page={revisedPage ? "true" : undefined}
        className={`${graph ? styles.mainGraph : styles.main}${canvasPicking ? " zc-picking" : ""}`}
        tabIndex={-1}
        onMouseUp={handleMainMouseUp}
        onClickCapture={canvasPicking ? handlePickElement : undefined}
      >
        {renderMainCanvas()}
        {children}
      </main>
      {graph ? null : footer}
    </>
  );
}
