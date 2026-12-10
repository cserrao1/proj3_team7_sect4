import { createElement, useEffect, useRef, useState } from "react";
import { buildChart } from "../lib/chartTree";

// Interactive chart. The drawing comes from buildChart (an SVG description); this component makes it
// respond:
//   - hover any bar, point or slice: a tooltip follows the pointer
//   - click (or Enter / Space) a bar, point or slice: it is selected, the rest dim, and the details show below
//   - click a legend entry: that series is hidden or shown again (a pie's legend selects the slice instead)
//   - + / - / Reset and drag to zoom and pan; Expand opens a large version (Esc or click outside to close)
const textOf = (node) => (typeof node === "string" ? node : (node?.children || []).map(textOf).join(""));
const isTitle = (c) => c && typeof c === "object" && c.tag === "title";

export default function Chart({ kind, data, title, width, height, expanded = false }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [selected, setSelected] = useState(null); // id of the selected bar / point / slice
  const [hidden, setHidden] = useState(() => new Set()); // series switched off in the legend
  const [tip, setTip] = useState(null); // { text, x, y } while hovering
  const [open, setOpen] = useState(false); // the large version
  const dragStart = useRef({ x: 0, y: 0 });
  const downAt = useRef(null);
  const moved = useRef(0);
  const viewportRef = useRef(null);

  const dataKey = JSON.stringify(data);
  useEffect(() => {
    setSelected(null);
    setHidden(new Set());
    setTip(null);
  }, [dataKey, kind]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const tree = buildChart(data, { kind, title, width: width || 440, height: height || 240 });

  if (!tree) {
    return (
      <p className="users__note">
      {kind === "pie" || kind === "donut"
        ? "There are no positive values to show as slices."
        : "None of the rows had a readable number in the chosen columns."}
        </p>
    );
  }

  // ----- turn the SVG description into React elements, wiring up the interactive parts -----
  let nextId = 0;
  const marks = {}; // id -> tooltip text
  const sliceId = {}; // slice number -> mark id (so a pie's legend can select its slice)

  const select = (id) => setSelected((cur) => (cur === id ? null : id));
  const toggleSeries = (si) =>
    setHidden((cur) => {
      const next = new Set(cur);
      next.has(si) ? next.delete(si) : next.add(si);
      return next;
    });
  const showTip = (e, text) => {
    const r = viewportRef.current?.getBoundingClientRect();
    if (r) setTip({ text, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const activate = (fn) => ({
    onClick: () => moved.current <= 4 && fn(), // a drag to pan isn't a click
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fn();
      }
    },
  });

  function toReact(node, key) {
    if (typeof node === "string") return node;
    if (!node || !node.tag) return null;
    const { class: cls = "", ...attrs } = node.attrs || {};
    const kids = Array.isArray(node.children) ? node.children : [];
    const tipNode = node.tag !== "svg" ? kids.find(isTitle) : null;
    const props = { ...attrs, key };
    let className = cls;

    if (tipNode) {
      // a bar, point or slice
      const id = nextId++;
      const text = textOf(tipNode);
      marks[id] = text;
      if (attrs["data-slice"] !== undefined) sliceId[attrs["data-slice"]] = id;
      className += " chart__mark";
      if (selected === id) className += " is-selected";
      else if (selected !== null) className += " is-dim";
      if (attrs["data-series"] !== undefined && hidden.has(attrs["data-series"])) className += " chart--off";
      Object.assign(props, {
        tabIndex: 0,
        role: "button",
        "aria-label": text,
        "aria-pressed": selected === id,
        onMouseEnter: (e) => showTip(e, text),
        onMouseMove: (e) => showTip(e, text),
        onMouseLeave: () => setTip(null),
        onFocus: () => setTip(null),
        ...activate(() => select(id)),
      });
    } else if (attrs["data-series"] !== undefined) {
      // a line or filled area belonging to a series
      if (hidden.has(attrs["data-series"])) className += " chart--off";
    } else if (attrs["data-legend"] !== undefined) {
      const si = attrs["data-legend"];
      className += ` chart__lg${hidden.has(si) ? " chart--legend-off" : ""}`;
      Object.assign(props, { tabIndex: 0, role: "button", "aria-pressed": !hidden.has(si), ...activate(() => toggleSeries(si)) });
    } else if (attrs["data-slice-key"] !== undefined) {
      const sk = attrs["data-slice-key"];
      className += " chart__lg";
      Object.assign(props, { tabIndex: 0, role: "button", ...activate(() => sliceId[sk] !== undefined && select(sliceId[sk])) });
    }

    return createElement(node.tag, { ...props, className: className.trim() || undefined }, ...kids.filter((c) => !(tipNode && isTitle(c))).map((c, i) => toReact(c, i)));
  }

  const reactTree = toReact(tree, "chart");

  const handleZoomIn = () => setZoom((prev) => Math.min(prev + 0.25, 3));
  const handleZoomOut = () => setZoom((prev) => Math.max(prev - 0.25, 1));
  const handleReset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleMouseDown = (e) => {
    setIsDragging(true);
    moved.current = 0;
    downAt.current = { x: e.clientX, y: e.clientY };
    dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const handleMouseMove = (e) => {
    if (!isDragging) return;
    if (downAt.current) moved.current = Math.max(moved.current, Math.abs(e.clientX - downAt.current.x), Math.abs(e.clientY - downAt.current.y));
    if (moved.current > 4) setTip(null);
    setPan({
      x: e.clientX - dragStart.current.x,
      y: e.clientY - dragStart.current.y,
    });
  };

  const handleMouseUp = () => setIsDragging(false);

  return (
    <div className="chart-wrapper" style={{ width: "100%" }}>
    <div className="chart-controls" style={{ display: "flex", gap: "6px", marginBottom: "8px", justifyContent: "flex-end" }}>
    <button className="btn-ghost" onClick={handleZoomIn} title="Zoom In">+</button>
    <button className="btn-ghost" onClick={handleZoomOut} title="Zoom Out">-</button>
    <button className="btn-ghost" onClick={handleReset} title="Reset View">Reset</button>
    {!expanded && <button className="btn-ghost" onClick={() => setOpen(true)} title="Open a larger version" aria-label="Expand chart">⤢ Expand</button>}
    </div>

    <div
    className="chart-viewport"
    ref={viewportRef}
    onMouseDown={handleMouseDown}
    onMouseMove={handleMouseMove}
    onMouseUp={handleMouseUp}
    onMouseLeave={() => { handleMouseUp(); setTip(null); }}
    style={{
      cursor: isDragging ? "grabbing" : "grab",
      overflow: "hidden",
      position: "relative",
      width: "100%",
      height: expanded ? "min(62vh, 520px)" : "260px",
      background: "var(--panel)",
          borderRadius: "10px",
          border: "1px solid var(--line)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
    }}
    >
    <div
    className="chart-container"
    style={{
      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "center center",
          transition: isDragging ? "none" : "transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
    }}
    >
    {reactTree}
    </div>
    {tip && !isDragging && <div className="chart-tip" role="presentation" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    </div>

    <div className="chart-detail" role="status" aria-live="polite">
      {selected !== null && marks[selected] ? (
        <>
          <strong>{marks[selected]}</strong>
          <button className="btn-ghost" onClick={() => setSelected(null)}>Clear</button>
        </>
      ) : (
        <span>Click a bar, point or slice for details{hidden.size ? ` · ${hidden.size} series hidden (click its legend entry to show it)` : ""}.</span>
      )}
    </div>

    {open && (
      <div className="chart-modal" role="dialog" aria-modal="true" aria-label={title || "Chart"} onClick={() => setOpen(false)}>
        <div className="chart-modal__card card" onClick={(e) => e.stopPropagation()}>
          <div className="chart-modal__head">
            <h2>{title || "Chart"}</h2>
            <button className="btn-ghost" onClick={() => setOpen(false)} aria-label="Close">Close ✕</button>
          </div>
          <Chart kind={kind} data={data} title={title} width={900} height={480} expanded />
        </div>
      </div>
    )}
    </div>
  );
}
