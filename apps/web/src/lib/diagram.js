// Lays out a validated architecture_diagram as top-to-bottom layers. Pure arithmetic: the component draws the result
// as escaped SVG, so nothing in the stored data is ever treated as markup or code.
const W = 168; const H = 56; const GAP_X = 24; const GAP_Y = 56; const PAD = 16; const PER_ROW = 3; const LANE = 14;
const LINE = 20; const MAX_LINES = 3;

function wrap(label) {
  const lines = [''];
  for (const word of label.split(/\s+/).filter(Boolean)) {
    for (const part of word.match(new RegExp(`.{1,${LINE}}`, 'gu')) ?? []) {
      const last = lines[lines.length - 1];
      if (!last) lines[lines.length - 1] = part;
      else if (last.length + part.length < LINE) lines[lines.length - 1] = `${last} ${part}`;
      else lines.push(part);
    }
  }
  if (lines.length > MAX_LINES) { lines.length = MAX_LINES; lines[MAX_LINES - 1] = `${lines[MAX_LINES - 1].slice(0, LINE - 1)}…`; }
  return lines;
}

/** Longest path from a source. Edges that close a cycle are ignored here and drawn as return lines. */
function depths(nodes, edges) {
  const next = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) next.get(e.from)?.push(e.to);
  const seen = new Map(); const order = []; const forward = [];
  const visit = (id) => {
    seen.set(id, 'open');
    for (const to of next.get(id)) {
      if (seen.get(to) === 'open') continue;
      forward.push([id, to]);
      if (!seen.has(to)) visit(to);
    }
    seen.set(id, 'done'); order.unshift(id);
  };
  const targets = new Set(edges.filter((e) => e.from !== e.to).map((e) => e.to));
  for (const n of [...nodes.filter((x) => !targets.has(x.id)), ...nodes]) if (!seen.has(n.id)) visit(n.id);
  const depth = new Map(nodes.map((n) => [n.id, 0]));
  for (const id of order) for (const [from, to] of forward) if (from === id) depth.set(to, Math.max(depth.get(to), depth.get(id) + 1));
  return depth;
}

export function layoutDiagram(nodes, edges = []) {
  const depth = depths(nodes, edges);
  const rows = [];
  for (let d = 0; d <= Math.max(...depth.values()); d++) {
    const layer = nodes.filter((n) => depth.get(n.id) === d);
    for (let i = 0; i < layer.length; i += PER_ROW) rows.push(layer.slice(i, i + PER_ROW));
  }
  const inner = Math.max(...rows.map((r) => r.length)) * (W + GAP_X) - GAP_X;
  const at = new Map();
  rows.forEach((row, r) => {
    const left = PAD + (inner - (row.length * (W + GAP_X) - GAP_X)) / 2;
    row.forEach((n, i) => at.set(n.id, { id: n.id, x: left + i * (W + GAP_X), y: PAD + r * (H + GAP_Y), w: W, h: H, row: r, lines: wrap(n.label) }));
  });

  // Spread the ends of a box's connections across its edge so that lines stay distinguishable.
  const spread = (key) => {
    const total = new Map(); for (const e of edges) total.set(e[key], (total.get(e[key]) ?? 0) + 1);
    const used = new Map();
    return (id) => { const i = used.get(id) ?? 0; used.set(id, i + 1); return at.get(id).x + (W * (i + 1)) / (total.get(id) + 1); };
  };
  const outX = spread('from'); const inX = spread('to');
  let lanes = 0; let numbered = 0;
  const drawn = edges.map((e) => {
    const a = at.get(e.from); const b = at.get(e.to);
    const x1 = outX(e.from); const x2 = inX(e.to); const y1 = a.y + H; const y2 = b.y;
    const number = e.label ? ++numbered : null;
    if (b.row === a.row + 1) return { number, path: `M${x1} ${y1}L${x2} ${y2}`, mark: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 } };
    // Anything else runs through the gaps between rows and a lane on the right, so it never crosses a box.
    const lane = PAD + inner + LANE * ++lanes;
    const down = y1 + GAP_Y / 4; const up = y2 - GAP_Y / 4;
    return { number, path: `M${x1} ${y1}V${down}H${lane}V${up}H${x2}V${y2}`, mark: { x: lane, y: (down + up) / 2 } };
  });
  return {
    width: PAD * 2 + inner + (lanes ? LANE * lanes + 10 : 0),
    height: PAD * 2 + rows.length * (H + GAP_Y) - GAP_Y,
    nodes: [...at.values()], edges: drawn,
  };
}
