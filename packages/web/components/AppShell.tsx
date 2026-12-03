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
  const { canvasPicking, revisedPage, handleMainMouseUp, handlePickElement, renderMainCanvas } =
    useCanvas();

  return (
    <>
      {canvasPicking ? (
        <p className="zc-pick-hint" role="status">
          Click any section, paragraph, table, or code block on the page to ask Nanocode about it. Press Escape to cancel.
        </p>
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
