export interface TreeViewNode {
  name: string;
  value?: unknown;
  children?: TreeViewNode[];
  attributes?: Record<string, string>;
}

interface PositionedNode {
  node: TreeViewNode;
  depth: number;
  x: number;
  y: number;
  children: PositionedNode[];
}

const svgNamespace = "http://www.w3.org/2000/svg";

function displayValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

function textElement(
  document: Document,
  className: string,
  value: string,
): SVGTextElement {
  const text = document.createElementNS(svgNamespace, "text");
  text.setAttribute("class", className);
  text.textContent = value;
  return text;
}

export function openInteractiveTreeWindow(root: TreeViewNode): boolean {
  const openedWindow = window.open("", "_blank");
  if (!openedWindow) return false;
  const popup: Window = openedWindow;

  popup.document.open();
  popup.document.write(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>Interactive parse tree · Candiru</title></head><body></body></html>",
  );
  popup.document.close();
  popup.opener = null;

  const document = popup.document;
  const style = document.createElement("style");
  style.textContent = `
    :root {
      color-scheme: dark;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #e9edf4;
      background: #10151c;
      font-synthesis: none;
      --mint: #86e8c0;
      --muted: #91a0b0;
      --violet: #baabff;
    }
    * { box-sizing: border-box; }
    body { width: 100vw; height: 100vh; margin: 0; overflow: hidden; }
    .tree-app { display: grid; grid-template-rows: auto 1fr; width: 100%; height: 100%; }
    .tree-toolbar {
      display: flex; align-items: center; justify-content: space-between; gap: 18px;
      padding: 14px 20px; border-bottom: 1px solid rgba(195, 211, 231, .1);
      background: rgba(23, 30, 39, .96);
    }
    .tree-title { min-width: 150px; }
    .tree-title strong { display: block; font-size: 14px; letter-spacing: -.02em; }
    .tree-title span { display: block; margin-top: 4px; color: var(--muted); font-size: 10px; }
    .tree-controls { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; }
    .tree-controls button {
      padding: 7px 10px; border: 1px solid rgba(195, 211, 231, .14); border-radius: 6px;
      background: #1b242e; color: #d3dce6; font: inherit; font-size: 10px; cursor: pointer;
    }
    .tree-controls button:hover { border-color: rgba(134, 232, 192, .4); color: #fff; }
    .tree-canvas { min-width: 0; min-height: 0; overflow: hidden; }
    svg { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
    svg:active { cursor: grabbing; }
    .edge { fill: none; stroke: rgba(136, 154, 176, .48); stroke-width: 1.5; }
    .node { outline: none; }
    .node rect { fill: #222b38; stroke: rgba(186, 171, 255, .46); stroke-width: 1.3; }
    .node.is-leaf rect { fill: #1b2c2a; stroke: rgba(134, 232, 192, .44); }
    .node.has-attributes rect { fill: #2b2824; stroke: rgba(242, 188, 132, .5); }
    .node-control { cursor: pointer; outline: none; }
    .node-control circle { fill: #16231f; stroke: var(--mint); stroke-width: 1.5; }
    .node-control-symbol { fill: var(--mint); font: 700 13px ui-sans-serif, system-ui, sans-serif; pointer-events: none; }
    .node-control:hover circle, .node-control:focus circle { fill: #26443a; stroke-width: 2.2; }
    .node-name { fill: #e3e7ed; font: 600 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
    .node-value { fill: #9eacba; font: 11px ui-sans-serif, system-ui, sans-serif; }
    @media (max-width: 650px) {
      .tree-toolbar { align-items: flex-start; flex-direction: column; padding: 12px; }
      .tree-controls { justify-content: flex-start; }
    }
  `;
  document.head.append(style);

  const app = document.createElement("main");
  app.className = "tree-app";
  const toolbar = document.createElement("header");
  toolbar.className = "tree-toolbar";
  const title = document.createElement("div");
  title.className = "tree-title";
  const heading = document.createElement("strong");
  heading.textContent = "Interactive parse tree";
  const instructions = document.createElement("span");
  instructions.textContent = "Use +/− to fold · drag to pan · scroll to zoom";
  title.append(heading, instructions);
  const controls = document.createElement("div");
  controls.className = "tree-controls";
  toolbar.append(title, controls);
  const canvas = document.createElement("div");
  canvas.className = "tree-canvas";
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", "Interactive parse tree with expandable nodes.");
  const graph = document.createElementNS(svgNamespace, "g");
  const edgeLayer = document.createElementNS(svgNamespace, "g");
  const nodeLayer = document.createElementNS(svgNamespace, "g");
  graph.append(edgeLayer, nodeLayer);
  svg.append(graph);
  canvas.append(svg);
  app.append(toolbar, canvas);
  document.body.append(app);

  const collapsed = new Set<TreeViewNode>();
  const parents = new Map<TreeViewNode, TreeViewNode | null>();
  const indexParents = (node: TreeViewNode, parent: TreeViewNode | null): void => {
    parents.set(node, parent);
    node.children?.forEach((child) => indexParents(child, node));
  };
  indexParents(root, null);
  const nodeElements = new Map<TreeViewNode, SVGGElement>();
  const removalTimers = new Map<TreeViewNode, number>();
  const animationFrames = new Map<TreeViewNode, number>();
  const animationDuration = popup.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : 280;
  let currentPositions = new Map<TreeViewNode, { x: number; y: number }>();
  let scale = 1;
  let translateX = 0;
  let translateY = 0;
  let pointer: { id: number; x: number; y: number } | null = null;

  const makeButton = (
    label: string,
    action: () => void,
    accessibleLabel = label,
  ): void => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", accessibleLabel);
    button.addEventListener("click", action);
    controls.append(button);
  };

  function layout(): { root: PositionedNode; width: number; height: number } {
    let leafIndex = 0;
    let deepest = 0;
    const visit = (node: TreeViewNode, depth: number): PositionedNode => {
      deepest = Math.max(deepest, depth);
      const children = collapsed.has(node)
        ? []
        : (node.children ?? []).map((child) => visit(child, depth + 1));
      const x = children.length
        ? children.reduce((sum, child) => sum + child.x, 0) / children.length
        : 110 + leafIndex++ * 220;
      return { node, depth, x, y: 80 + depth * 150, children };
    };
    const positionedRoot = visit(root, 0);
    return {
      root: positionedRoot,
      width: Math.max(420, leafIndex * 220 + 110),
      height: Math.max(250, (deepest + 1) * 150 + 40),
    };
  }

  const applyTransform = (): void => {
    graph.setAttribute(
      "transform",
      `matrix(${scale} 0 0 ${scale} ${translateX} ${translateY})`,
    );
  };

  function fit(animate = false): void {
    const dimensions = layout();
    const width = Math.max(320, svg.clientWidth || 900);
    const height = Math.max(240, svg.clientHeight || 620);
    scale = Math.min((width - 56) / dimensions.width, (height - 72) / dimensions.height, 1.4);
    translateX = (width - dimensions.width * scale) / 2;
    translateY = (height - dimensions.height * scale) / 2;
    graph.style.transition = animate && animationDuration > 0
      ? `transform ${animationDuration}ms ease`
      : "";
    applyTransform();
    if (animate && animationDuration > 0) {
      popup.setTimeout(() => {
        graph.style.transition = "";
      }, animationDuration + 40);
    }
  }

  function nearestVisibleAncestor(
    node: TreeViewNode,
    positions: Map<TreeViewNode, { x: number; y: number }>,
  ): { x: number; y: number } {
    let parent = parents.get(node) ?? null;
    while (parent) {
      const position = positions.get(parent);
      if (position) return position;
      parent = parents.get(parent) ?? null;
    }
    return { x: 110, y: 80 };
  }

  function cancelNodeAnimation(node: TreeViewNode): void {
    const timer = removalTimers.get(node);
    if (timer !== undefined) {
      popup.clearTimeout(timer);
      removalTimers.delete(node);
    }
    const frame = animationFrames.get(node);
    if (frame !== undefined) {
      popup.cancelAnimationFrame(frame);
      animationFrames.delete(node);
    }
  }

  function scheduleNodeFrame(node: TreeViewNode, callback: () => void): void {
    cancelNodeAnimation(node);
    const frame = popup.requestAnimationFrame(() => {
      animationFrames.delete(node);
      callback();
    });
    animationFrames.set(node, frame);
  }

  function createNodeElement(node: TreeViewNode): SVGGElement {
    const group = document.createElementNS(svgNamespace, "g");
    group.setAttribute("class", [
      "node",
      (node.children?.length ?? 0) > 0 ? "" : "is-leaf",
      node.attributes && Object.keys(node.attributes).length > 0 ? "has-attributes" : "",
    ].filter(Boolean).join(" "));
    group.setAttribute("role", "group");
    group.setAttribute(
      "aria-label",
      `${node.name}${displayValue(node.value) ? `: ${displayValue(node.value)}` : ""}`,
    );

    const details = [
      node.name,
      displayValue(node.value),
      node.attributes ? JSON.stringify(node.attributes) : "",
    ].filter(Boolean).join(" · ");
    const tooltip = document.createElementNS(svgNamespace, "title");
    tooltip.textContent = details;
    group.append(tooltip);

    const rect = document.createElementNS(svgNamespace, "rect");
    rect.setAttribute("x", "-92");
    rect.setAttribute("y", "-42");
    rect.setAttribute("width", "184");
    rect.setAttribute("height", "84");
    rect.setAttribute("rx", "12");
    group.append(rect);

    const name = node.name.length > 24 ? `${node.name.slice(0, 22)}…` : node.name;
    const nameLabel = textElement(document, "node-name", name);
    nameLabel.setAttribute("text-anchor", "middle");
    nameLabel.setAttribute("y", "-5");
    group.append(nameLabel);

    const value = displayValue(node.value);
    const valueLabel = textElement(
      document,
      "node-value",
      value.length > 26 ? `${value.slice(0, 24)}…` : value,
    );
    valueLabel.setAttribute("text-anchor", "middle");
    valueLabel.setAttribute("y", "19");
    group.append(valueLabel);

    if (node.children?.length) {
      const control = document.createElementNS(svgNamespace, "g");
      control.setAttribute("class", "node-control");
      control.setAttribute("role", "button");
      control.setAttribute("tabindex", "0");
      control.addEventListener("pointerdown", (event) => event.stopPropagation());
      const toggle = (): void => {
        if (collapsed.has(node)) collapsed.delete(node);
        else collapsed.add(node);
        render(true);
      };
      control.addEventListener("click", toggle);
      control.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggle();
        }
      });

      const circle = document.createElementNS(svgNamespace, "circle");
      circle.setAttribute("cx", "0");
      circle.setAttribute("cy", "42");
      circle.setAttribute("r", "10");
      control.append(circle);
      const symbol = textElement(
        document,
        "node-control-symbol",
        collapsed.has(node) ? "+" : "−",
      );
      symbol.setAttribute("text-anchor", "middle");
      symbol.setAttribute("y", "46");
      control.append(symbol);
      group.append(control);
    }
    return group;
  }

  function updateNodeControl(node: TreeViewNode, group: SVGGElement): void {
    if (!node.children?.length) return;
    const control = group.querySelector<SVGGElement>(".node-control");
    if (!control) return;
    const isExpanded = !collapsed.has(node);
    control.setAttribute("aria-expanded", String(isExpanded));
    control.setAttribute(
      "aria-label",
      `${isExpanded ? "Collapse" : "Expand"} ${node.name}`,
    );
    const symbol = control.querySelector<SVGTextElement>(".node-control-symbol");
    if (symbol) symbol.textContent = isExpanded ? "−" : "+";
  }

  function render(animate = false): void {
    const dimensions = layout();
    const viewportWidth = Math.max(320, svg.clientWidth || 900);
    const viewportHeight = Math.max(240, svg.clientHeight || 620);
    svg.setAttribute("viewBox", `0 0 ${viewportWidth} ${viewportHeight}`);
    const positioned: PositionedNode[] = [];
    const positions = new Map<TreeViewNode, { x: number; y: number }>();
    const collect = (node: PositionedNode): void => {
      positioned.push(node);
      positions.set(node.node, { x: node.x, y: node.y });
      node.children.forEach(collect);
    };
    collect(dimensions.root);

    edgeLayer.replaceChildren();
    for (const parent of positioned) {
      for (const child of parent.children) {
        const edge = document.createElementNS(svgNamespace, "path");
        const startY = parent.y + 52;
        const endY = child.y - 42;
        edge.setAttribute(
          "d",
          `M ${parent.x} ${startY} C ${parent.x} ${(startY + endY) / 2}, ${child.x} ${(startY + endY) / 2}, ${child.x} ${endY}`,
        );
        edge.setAttribute("class", "edge");
        edgeLayer.append(edge);
        if (animate && animationDuration > 0) {
          edge.style.opacity = "0";
          edge.style.transition = `opacity ${animationDuration}ms ease`;
          popup.requestAnimationFrame(() => {
            edge.style.opacity = "1";
          });
        }
      }
    }

    const visibleNodes = new Set(positions.keys());
    for (const [node, group] of nodeElements) {
      if (visibleNodes.has(node)) continue;
      if (!animate || animationDuration === 0) {
        cancelNodeAnimation(node);
        group.remove();
        nodeElements.delete(node);
        continue;
      }

      const target = nearestVisibleAncestor(node, positions);
      group.classList.add("is-exiting");
      group.style.pointerEvents = "none";
      group.style.transition =
        `transform ${animationDuration}ms cubic-bezier(.2,.7,.2,1), opacity ${animationDuration}ms ease`;
      scheduleNodeFrame(node, () => {
        if (currentPositions.has(node) || nodeElements.get(node) !== group) return;
        group.setAttribute("transform", `translate(${target.x}, ${target.y}) scale(.65)`);
        group.style.opacity = "0";
      });
      const timer = popup.setTimeout(() => {
        if (!currentPositions.has(node) && nodeElements.get(node) === group) {
          group.remove();
          nodeElements.delete(node);
        }
        removalTimers.delete(node);
      }, animationDuration + 40);
      removalTimers.set(node, timer);
    }

    for (const item of positioned) {
      const node = item.node;
      let group = nodeElements.get(node);
      const isNew = !group;
      if (!group) {
        group = createNodeElement(node);
        nodeElements.set(node, group);
      } else {
        cancelNodeAnimation(node);
        group.classList.remove("is-exiting");
        group.style.pointerEvents = "";
      }

      updateNodeControl(node, group);
      group.style.transition = animate && animationDuration > 0
        ? `transform ${animationDuration}ms cubic-bezier(.2,.7,.2,1), opacity ${animationDuration}ms ease`
        : "";
      if (isNew && animate && animationDuration > 0) {
        const origin = nearestVisibleAncestor(node, currentPositions);
        group.setAttribute("transform", `translate(${origin.x}, ${origin.y}) scale(.65)`);
        group.style.opacity = "0";
        nodeLayer.append(group);
        group.getBoundingClientRect();
        scheduleNodeFrame(node, () => {
          const current = currentPositions.get(node);
          if (!current) return;
          group?.setAttribute("transform", `translate(${current.x}, ${current.y})`);
          if (group) group.style.opacity = "1";
        });
      } else {
        group.setAttribute("transform", `translate(${item.x}, ${item.y})`);
        group.style.opacity = "1";
      }
      nodeLayer.append(group);
    }
    currentPositions = positions;
  }

  const zoomBy = (factor: number): void => {
    const rect = svg.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    const nextScale = Math.min(3, Math.max(0.25, scale * factor));
    const ratio = nextScale / scale;
    translateX = centerX - (centerX - translateX) * ratio;
    translateY = centerY - (centerY - translateY) * ratio;
    scale = nextScale;
    applyTransform();
  };

  makeButton("Fit", fit);
  makeButton("−", () => zoomBy(1 / 1.2), "Zoom out");
  makeButton("+", () => zoomBy(1.2), "Zoom in");
  makeButton("Collapse all", () => {
    const collect = (node: TreeViewNode): void => {
      if (node.children?.length) collapsed.add(node);
      node.children?.forEach(collect);
    };
    collect(root);
    render(true);
    fit(true);
  });
  makeButton("Expand all", () => {
    collapsed.clear();
    render(true);
    fit(true);
  });

  svg.addEventListener("pointerdown", (event) => {
    const rect = svg.getBoundingClientRect();
    pointer = {
      id: event.pointerId,
      x: event.clientX - rect.left - translateX,
      y: event.clientY - rect.top - translateY,
    };
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const rect = svg.getBoundingClientRect();
    translateX = event.clientX - rect.left - pointer.x;
    translateY = event.clientY - rect.top - pointer.y;
    applyTransform();
  });
  const endPan = (event: PointerEvent): void => {
    if (pointer?.id === event.pointerId) pointer = null;
  };
  svg.addEventListener("pointerup", endPan);
  svg.addEventListener("pointercancel", endPan);
  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = svg.getBoundingClientRect();
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const nextScale = Math.min(3, Math.max(0.25, scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1)));
    const ratio = nextScale / scale;
    translateX = cursorX - (cursorX - translateX) * ratio;
    translateY = cursorY - (cursorY - translateY) * ratio;
    scale = nextScale;
    applyTransform();
  }, { passive: false });
  popup.addEventListener("resize", () => {
    render();
    fit();
  });

  render();
  popup.requestAnimationFrame(() => fit());
  return true;
}
