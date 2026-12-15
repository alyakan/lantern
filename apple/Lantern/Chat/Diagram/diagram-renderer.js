// The phone's hidden diagram renderer (apple/Lantern/Chat/DiagramView.swift calls lanternDraw). Mermaid draws a source as
// SVG, as on the Mac (src/lib/mermaid.ts), in its strict security level; an SVG block is taken as written and is never put in
// this page: it is only read in a detached document and drawn through an <img>, where nothing in it can run or load. Either
// way the drawing comes back as PNG with the SVG itself (for full screen, which shows it with scripts off).
"use strict";
const FONT = '-apple-system, system-ui, "Helvetica Neue", sans-serif';
let counter = 0;
// Mermaid's settings are global and its renders share the page, so one draws at a time.
let queue = Promise.resolve();

function lanternDraw(kind, source, vars, dark, maxPoints, scale, maxPixels) {
  const run = () => draw(kind, source, vars, dark, maxPoints, scale, maxPixels);
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

async function draw(kind, source, vars, dark, maxPoints, scale, maxPixels) {
  let svg = source;
  if (kind === "mermaid") {
    if (typeof mermaid === "undefined") throw new Error("Mermaid isn't loaded.");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: Object.assign({ darkMode: dark, fontFamily: FONT }, vars),
      fontFamily: FONT,
      // An edge's words are ringed in the card's colour, so its line stops at them rather than running through.
      themeCSS: `.edgeLabel text { paint-order: stroke; stroke: ${vars.background || "transparent"}; stroke-width: 5px; stroke-linejoin: round; }`,
      // Labels as SVG text, not HTML: a drawing with HTML in it can't be made a picture in WebKit.
      htmlLabels: false,
      flowchart: { htmlLabels: false, useMaxWidth: false, padding: 12, diagramPadding: 12 },
      sequence: { useMaxWidth: false },
      class: { htmlLabels: false, useMaxWidth: false },
      state: { useMaxWidth: false },
      er: { useMaxWidth: false },
      gantt: { useMaxWidth: false },
      journey: { useMaxWidth: false },
      pie: { useMaxWidth: false },
      mindmap: { useMaxWidth: false },
      timeline: { useMaxWidth: false },
    });
    const id = `lantern-diagram-${++counter}`;
    try {
      await mermaid.parse(source);
      svg = (await mermaid.render(id, source)).svg;
    } finally {
      // A diagram that doesn't parse leaves its error drawing behind in the page.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  }
  const { xml, w, h } = await normalise(svg);
  const pixels = await picture(xml, w, h, maxPoints, scale, maxPixels);
  return { png: pixels, svg: xml, w, h };
}

/** An <img> of some SVG markup, decoded: scripts in it don't run and nothing it names loads. */
async function image(xml) {
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  await img.decode();
  return img;
}

/**
 * The drawing with its own size written on it (width, height and a viewBox), so an <img> and the full-screen page agree.
 * It is read in a document of its own (DOMParser's: inert, nothing in it runs) and never added to this page.
 */
async function normalise(svg) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.localName !== "svg" || doc.getElementsByTagName("parsererror").length) {
    throw new Error("This isn't an SVG drawing.");
  }
  const number = (v) => {
    const m = /^\s*([\d.]+)\s*(px)?\s*$/.exec(v || "");
    return m ? Number(m[1]) : null;
  };
  const box = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every((n) => Number.isFinite(n)) && box[2] > 0 && box[3] > 0;
  let w = number(root.getAttribute("width"));
  let h = number(root.getAttribute("height"));
  if (hasBox && (!w || !h)) {
    // Mermaid writes width="100%" or a max-width style; the viewBox is its real size.
    const ratio = box[2] / box[3];
    if (w && !h) h = w / ratio;
    else if (h && !w) w = h * ratio;
    else { w = box[2]; h = box[3]; }
  }
  if (!w || !h) {
    // No size and no viewBox: the size an <img> gives it (WebKit's default for one, 300 by 150).
    const img = await image(new XMLSerializer().serializeToString(root));
    w = w || img.naturalWidth || 300;
    h = h || img.naturalHeight || 150;
  }
  if (!(w > 0 && h > 0)) throw new Error("The drawing has no size.");
  if (!hasBox) root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  if (!root.getAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  root.setAttribute("width", String(w));
  root.setAttribute("height", String(h));
  root.style.removeProperty("max-width");
  return { xml: new XMLSerializer().serializeToString(root), w, h };
}

/** The drawing as a PNG: at most maxPoints wide at the screen's scale, and never more than maxPixels in all. */
async function picture(xml, w, h, maxPoints, scale, maxPixels) {
  let s = scale * Math.min(1, maxPoints / w);
  s = Math.min(s, Math.sqrt(maxPixels / (w * h)));
  const img = await image(xml);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * s));
  canvas.height = Math.max(1, Math.round(h * s));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
