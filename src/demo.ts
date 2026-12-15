import Lexer from "./lexer";
import Parser from "./parser";
import BooleanJSONVisitor from "./visitors/booleanjsonvisitor";
import MathJSONVisitor from "./visitors/mathjsonvisitor";
import XMLJSONVisitor from "./visitors/xmljsonvisitor";
import XMLParseTimeVisitor from "./visitors/xmlparsetimevisitor";

type TokenDefinition = [RegExp, string, boolean?];
type GrammarRule = [string[], string, string[]?];
type ParseNode = {
  name: string;
  value?: unknown;
  children?: ParseNode[];
  attributes?: Record<string, string>;
};
type DemoMode = "boolean" | "arithmetic" | "xml";

const booleanTokens: TokenDefinition[] = [
  [/\s+/, "", true],
  [/&&/, "&"],
  [/AND/i, "&"],
  [/\|\|/, "|"],
  [/OR/i, "|"],
  [/\^/, "^"],
  [/XOR/i, "^"],
  [/\!/, "!"],
  [/NOT/i, "!"],
  [/\(/, "("],
  [/\)/, ")"],
  [/(true)(?![a-zA-Z0-9])/i, "TRUE"],
  [/(false)(?![a-zA-Z0-9])/i, "FALSE"],
  [/[a-zA-Z]+/, "IDENT"],
];

const booleanGrammar: GrammarRule[] = [
  [["TRUE"], "BOOLEAN"],
  [["FALSE"], "BOOLEAN"],
  [["IDENT"], "BOOLEAN"],
  [["!", "BOOLEAN"], "BOOLEAN"],
  [["BOOLEAN", "&", "BOOLEAN"], "BOOLEAN"],
  [["BOOLEAN", "^", "BOOLEAN"], "BOOLEAN"],
  [["BOOLEAN", "|", "BOOLEAN"], "BOOLEAN"],
  [["(", "BOOLEAN", ")"], "BOOLEAN"],
];

const arithmeticTokens: TokenDefinition[] = [
  [/\s+/, "", true],
  [/\^/, "^"],
  [/\(/, "("],
  [/\)/, ")"],
  [/\+/, "+"],
  [/-/, "-"],
  [/\*/, "*"],
  [/\//, "/"],
  [/(?:\d+\.?\d*|\.\d+)/, "NUM_LIT"],
];

const arithmeticGrammar: GrammarRule[] = [
  [["NUMERIC", "^", "NUMERIC"], "NUMERIC"],
  [["NUMERIC", "*", "NUMERIC"], "NUMERIC", ["^"]],
  [["NUMERIC", "/", "NUMERIC"], "NUMERIC", ["^"]],
  [["NUMERIC", "+", "NUMERIC"], "NUMERIC", ["*", "/", "^"]],
  [["NUMERIC", "-", "NUMERIC"], "NUMERIC", ["*", "/", "^"]],
  [["NUM_LIT"], "NUMERIC"],
  [["(", "NUMERIC", ")"], "NUMERIC"],
];

const xmlTokens: TokenDefinition[] = [
  [/\s+/, "", true],
  [/<!--/, "OPENCOMMENT"],
  [/-->/, "CLOSECOMMENT"],
  [/\//, "/"],
  [/>/, ">"],
  [/</, "<"],
  [/=/, "="],
  [/"/, '"'],
  [/'/, '"'],
  [/[-+]?[0-9]*\.?[0-9]+/, "NUM_LIT"],
  [/[a-zA-Z]+[a-zA-Z0-9-]*/, "IDENT"],
  [/[^<]+/, "#TEXT_NODE"],
];

const xmlGrammar: GrammarRule[] = [
  [["OPENCOMMENT", "WILDCARD", "CLOSECOMMENT"], "COMMENT"],
  [["COMMENT"], "#TEXT_NODE"],
  [["<", "/", "IDENT", ">"], "CLOSETAG"],
  [["<", "IDENT", ">"], "OPENTAG"],
  [["<", "IDENT", "/", ">"], "XMLNODE"],
  [["<", "IDENT", "IDENT", "=", '"', "WILDCARD", '"'], "OPENTAGSTART"],
  [["OPENTAGSTART", "IDENT", "=", '"', "WILDCARD", '"'], "OPENTAGSTART"],
  [["OPENTAGSTART", ">"], "OPENTAG"],
  [["IDENT", "IDENT"], "#TEXT_NODE"],
  [["IDENT", "#TEXT_NODE"], "#TEXT_NODE"],
  [["#TEXT_NODE", "#TEXT_NODE"], "#TEXT_NODE"],
  [["XMLNODE", "#TEXT_NODE"], "#TEXT_NODE"],
  [["XMLNODES", "#TEXT_NODE"], "#TEXT_NODE"],
  [["#TEXT_NODE", "XMLNODE"], "#TEXT_NODE"],
  [["#TEXT_NODE", "XMLNODES"], "#TEXT_NODE"],
  [["OPENTAG", "CLOSETAG"], "XMLNODE"],
  [["OPENTAG", "#TEXT_NODE", "CLOSETAG"], "XMLNODE"],
  [["OPENTAG", "XMLNODE", "CLOSETAG"], "XMLNODE"],
  [["XMLNODE", "XMLNODE"], "XMLNODES"],
  [["OPENTAG", "XMLNODES", "CLOSETAG"], "XMLNODE"],
];

const modeDetails: Record<DemoMode, {
  title: string;
  badge: string;
  hint: string;
  samples: string[];
  sampleLabels: string[];
  answerLabel: string;
}> = {
  boolean: {
    title: "Boolean expression",
    badge: "LOGIC",
    hint: "Try AND, OR, NOT, XOR, parentheses, or true/false.",
    samples: [
      "((d AND c)) OR (NOT b AND a) AND (NOT d OR NOT a) AND (NOT c OR NOT b)",
      "a AND NOT b",
    ],
    sampleLabels: ["Nested logic", "Short & simple"],
    answerLabel: "EXPRESSION VALUE",
  },
  arithmetic: {
    title: "Arithmetic expression",
    badge: "MATH",
    hint: "Use +, −, ×, ÷, exponentiation, and parentheses.",
    samples: [
      "1 + 2 ^ (5 - 2) * 3",
      "(8.5 + 3.5) / 4",
    ],
    sampleLabels: ["PEMDAS", "Decimals"],
    answerLabel: "CALCULATED VALUE",
  },
  xml: {
    title: "XML document",
    badge: "MARKUP",
    hint: "Parse nested tags, text, comments, and quoted attributes.",
    samples: [
      '<library><book genre="science">A small parse tree</book></library>',
      '<note mood="curious">Hello, parser!</note>',
    ],
    sampleLabels: ["Nested tags", "Simple element"],
    answerLabel: "DOCUMENT STATUS",
  },
};

const defaultBooleanState: Record<string, boolean> = {
  a: false,
  b: true,
  c: false,
  d: true,
  e: false,
  f: true,
  g: false,
  h: true,
  i: false,
};

const booleanKeywords = new Set(["and", "or", "not", "xor", "true", "false"]);
const state: Record<string, boolean> = { ...defaultBooleanState };
let currentMode: DemoMode = "boolean";

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing demo element: #${id}`);
  }
  return element as T;
}

function runBoolean(statement: string): ParseNode {
  const lexer = new Lexer(booleanTokens);
  const parser = new Parser(booleanGrammar);
  parser.setState(state);
  const tokens = lexer.tokenize(statement);
  const parseTree = parser.parse(tokens);
  if (parseTree.length === 0) {
    throw new Error("This expression did not produce a parse tree.");
  }
  return parseTree[0].visit(new BooleanJSONVisitor(state)) as ParseNode;
}

function runArithmetic(statement: string): ParseNode {
  const lexer = new Lexer(arithmeticTokens);
  const parser = new Parser(arithmeticGrammar);
  const tokens = lexer.tokenize(statement);
  const parseTree = parser.parse(tokens);
  if (parseTree.length === 0) {
    throw new Error("This expression did not produce a parse tree.");
  }
  return parseTree[0].visit(new MathJSONVisitor({})) as ParseNode;
}

function runXml(statement: string): ParseNode {
  const lexer = new Lexer(xmlTokens);
  const parser = new Parser(xmlGrammar);
  const tokens = lexer.tokenize(statement);
  const parseTree = parser.parse(tokens, new XMLParseTimeVisitor());
  if (parseTree.length === 0) {
    throw new Error("This document did not produce a parse tree.");
  }
  const result = parseTree[0].visit(new XMLJSONVisitor({})) as ParseNode | ParseNode[];
  return Array.isArray(result) ? { name: "document", children: result } : result;
}

function showError(message: string): void {
  const error = getElement<HTMLDivElement>("error-message");
  error.textContent = message;
  error.hidden = false;
  getElement<HTMLDivElement>("tree-container").replaceChildren();
  getElement<HTMLElement>("answer-value").textContent = "—";
  getElement<HTMLElement>("answer-detail").textContent = "Fix the expression and try again.";
  getElement<HTMLDivElement>("answer-card").classList.add("has-error");
  getElement<HTMLDivElement>("answer-card").classList.remove("is-true", "is-false");
}

function formatValue(value: unknown): string {
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(value)
      : String(value);
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (value === undefined || value === null) {
    return "";
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function evaluate(): void {
  const statement = getElement<HTMLTextAreaElement>("statement").value.trim();
  if (!statement) {
    showError("Enter an expression or document to parse.");
    return;
  }

  const error = getElement<HTMLDivElement>("error-message");
  error.hidden = true;
  error.textContent = "";
  getElement<HTMLDivElement>("answer-card").classList.remove("has-error");
  getElement<HTMLElement>("answer-label").textContent = modeDetails[currentMode].answerLabel;

  try {
    const tree = currentMode === "boolean"
      ? runBoolean(statement)
      : currentMode === "arithmetic"
        ? runArithmetic(statement)
        : runXml(statement);
    const value = tree.value;
    const answer = currentMode === "xml" ? "WELL-FORMED" : formatValue(value);

    getElement<HTMLElement>("answer-label").textContent = modeDetails[currentMode].answerLabel;
    getElement<HTMLElement>("answer-value").textContent = answer;
    const variables = currentMode === "boolean" ? collectVariables(statement) : {};
    getElement<HTMLElement>("answer-detail").textContent = currentMode === "xml"
      ? "The tags are balanced and the document is ready."
      : currentMode === "boolean"
        ? `Evaluated with ${Object.keys(variables).length} variable${Object.keys(variables).length === 1 ? "" : "s"}.`
        : "Calculated from the parse tree — decimals included.";
    getElement<HTMLDivElement>("answer-card").classList.toggle(
      "is-true",
      value === true,
    );
    getElement<HTMLDivElement>("answer-card").classList.toggle(
      "is-false",
      value === false,
    );
    renderTree(tree);
  } catch (caught) {
    showError(caught instanceof Error ? caught.message : String(caught));
  }
}

function collectVariables(statement: string): Record<string, boolean> {
  const variables: Record<string, boolean> = {};
  const names = statement.match(/[a-zA-Z]+/g) ?? [];
  for (const name of names) {
    if (!booleanKeywords.has(name.toLowerCase())) {
      if (state[name] === undefined) {
        state[name] = false;
      }
      variables[name] = state[name];
    }
  }
  return variables;
}

function renderVariables(): void {
  const container = getElement<HTMLDivElement>("variables");
  container.replaceChildren();
  if (currentMode !== "boolean") {
    container.hidden = true;
    return;
  }

  const variables = collectVariables(getElement<HTMLTextAreaElement>("statement").value);
  const names = Object.keys(variables);
  container.hidden = names.length === 0;
  if (names.length === 0) {
    return;
  }

  const heading = document.createElement("span");
  heading.className = "variables-label";
  heading.textContent = "VARIABLES";
  container.append(heading);

  for (const name of names) {
    const button = document.createElement("button");
    button.className = `variable-chip${variables[name] ? " is-on" : ""}`;
    button.type = "button";
    button.setAttribute("aria-pressed", String(variables[name]));
    button.setAttribute("aria-label", `${name} is ${variables[name] ? "true" : "false"}`);
    const variableName = document.createElement("span");
    variableName.textContent = name;
    const variableValue = document.createElement("b");
    variableValue.textContent = variables[name] ? "TRUE" : "FALSE";
    button.append(variableName, variableValue);
    button.addEventListener("click", () => {
      state[name] = !state[name];
      renderVariables();
      evaluate();
    });
    container.append(button);
  }
}

type PositionedNode = {
  node: ParseNode;
  depth: number;
  x: number;
  y: number;
  children: PositionedNode[];
};

function layoutTree(root: ParseNode): { root: PositionedNode; width: number; height: number } {
  let leafIndex = 0;
  let deepest = 0;

  const visit = (node: ParseNode, depth: number): PositionedNode => {
    deepest = Math.max(deepest, depth);
    const children = (Array.isArray(node.children) ? node.children : [])
      .map((child) => visit(child, depth + 1));
    const x = children.length
      ? children.reduce((total, child) => total + child.x, 0) / children.length
      : 90 + leafIndex++ * 184;
    return { node, depth, x, y: 58 + depth * 122, children };
  };

  const positionedRoot = visit(root, 0);
  const width = Math.max(360, leafIndex * 184 + 90);
  const height = Math.max(210, (deepest + 1) * 122 + 30);
  return { root: positionedRoot, width, height };
}

function renderTree(tree: ParseNode): void {
  const container = getElement<HTMLDivElement>("tree-container");
  container.replaceChildren();
  const layout = layoutTree(tree);
  const svgNamespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.classList.add("tree-svg");
  svg.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Interactive parse tree");

  const positioned: PositionedNode[] = [];
  const collect = (node: PositionedNode): void => {
    positioned.push(node);
    node.children.forEach(collect);
  };
  collect(layout.root);

  for (const parent of positioned) {
    for (const child of parent.children) {
      const edge = document.createElementNS(svgNamespace, "path");
      const startY = parent.y + 35;
      const endY = child.y - 36;
      edge.setAttribute(
        "d",
        `M ${parent.x} ${startY} C ${parent.x} ${(startY + endY) / 2}, ${child.x} ${(startY + endY) / 2}, ${child.x} ${endY}`,
      );
      edge.classList.add("tree-edge");
      svg.append(edge);
    }
  }

  for (const item of positioned) {
    const node = item.node;
    const group = document.createElementNS(svgNamespace, "g");
    group.setAttribute("transform", `translate(${item.x}, ${item.y})`);
    const isLeaf = item.children.length === 0;
    const classes = ["tree-node"];
    if (isLeaf) classes.push("is-leaf");
    if (node.value === true) classes.push("is-true");
    if (node.value === false) classes.push("is-false");
    if (currentMode === "xml") classes.push("is-xml");
    group.classList.add(...classes);

    const rect = document.createElementNS(svgNamespace, "rect");
    rect.setAttribute("x", "-70");
    rect.setAttribute("y", "-34");
    rect.setAttribute("width", "140");
    rect.setAttribute("height", "70");
    rect.setAttribute("rx", "13");
    group.append(rect);

    const title = document.createElementNS(svgNamespace, "text");
    title.setAttribute("class", "tree-node-name");
    title.setAttribute("text-anchor", "middle");
    title.setAttribute("y", isLeaf ? "-3" : "-1");
    title.textContent = node.name.length > 18 ? `${node.name.slice(0, 16)}…` : node.name;
    group.append(title);

    const value = document.createElementNS(svgNamespace, "text");
    value.setAttribute("class", "tree-node-value");
    value.setAttribute("text-anchor", "middle");
    value.setAttribute("y", "19");
    const display = formatValue(node.value);
    value.textContent = display.length > 22 ? `${display.slice(0, 20)}…` : display;
    group.append(value);
    if (node.attributes && Object.keys(node.attributes).length > 0) {
      group.setAttribute("aria-label", `${node.name}; attributes ${JSON.stringify(node.attributes)}`);
      group.setAttribute("tabindex", "0");
      group.setAttribute("class", `${classes.join(" ")} has-attributes`);
      group.addEventListener("click", () => {
        getElement<HTMLElement>("answer-detail").textContent =
          `${node.name} attributes: ${JSON.stringify(node.attributes)}`;
      });
    }
    svg.append(group);
  }

  container.append(svg);
}

function changeMode(mode: DemoMode): void {
  currentMode = mode;
  const details = modeDetails[mode];
  getElement<HTMLHeadingElement>("editor-title").textContent = details.title;
  getElement<HTMLSpanElement>("language-pill").textContent = details.badge;
  getElement<HTMLElement>("editor-hint").textContent = details.hint;
  getElement<HTMLTextAreaElement>("statement").value = details.samples[0];
  document.querySelectorAll<HTMLButtonElement>(".sample-button").forEach((button, index) => {
    button.textContent = details.sampleLabels[index] ?? "Sample";
  });
  document.querySelectorAll<HTMLButtonElement>(".mode-tab").forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  renderVariables();
  evaluate();
}

export function startDemo(): void {
  getElement<HTMLButtonElement>("run-button").addEventListener("click", evaluate);
  getElement<HTMLTextAreaElement>("statement").addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      evaluate();
    }
  });
  document.querySelectorAll<HTMLButtonElement>(".mode-tab").forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode as DemoMode;
      changeMode(mode);
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".sample-button").forEach((button) => {
    button.addEventListener("click", () => {
      const sample = modeDetails[currentMode].samples[Number(button.dataset.sample)];
      if (sample !== undefined) {
        getElement<HTMLTextAreaElement>("statement").value = sample;
        renderVariables();
        evaluate();
      }
    });
  });
  getElement<HTMLTextAreaElement>("statement").addEventListener("input", renderVariables);
  changeMode("boolean");
}
