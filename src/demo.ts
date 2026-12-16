import Lexer from "./lexer";
import { parseXmlDocument } from "./experimental/xml-parser";
import {
  describeLanguageEngine,
  naturalLanguageRules,
  parseNaturalLanguage,
} from "./experimental/natural-language";
import {
  ChartParser,
  LinearFeatureScorer,
  enumerateParses,
} from "./experimental/chart-parser";
import {
  loadSemanticFeedback,
  saveSemanticFeedback,
  serializeSemanticFeedback,
} from "./experimental/semantic-feedback";
import { scanNaturalLanguageTokens } from "./experimental/natural-language";
import { scanXmlTokens } from "./experimental/xml-parser";
import { openInteractiveTreeWindow } from "./interactive-tree-window";
import type {
  ChartToken,
  GrammarSymbol,
  PreferenceUpdate,
  ParseForest,
  ParseTree,
  ParseTreeChild,
  ProductionRule,
} from "./experimental/chart-parser";
import type {
  LanguageCandidate,
  LanguageEngine,
  LanguageExperimentResult,
} from "./experimental/natural-language";
import type { SemanticFeedbackEntry } from "./experimental/semantic-feedback";
import type { TreeViewNode } from "./interactive-tree-window";

type TokenDefinition = [RegExp, string, boolean?];
type ChartMode = "boolean" | "arithmetic" | "program";
type ParseNode = TreeViewNode;
type EvaluatedParse = {
  node: ParseNode;
  value: unknown;
  text: string;
};
type RankedParse = {
  key: string;
  tree: ParseTree;
  features: Record<string, number>;
  score: number;
  evaluated: EvaluatedParse;
};
type ActiveChartResult = {
  mode: ChartMode;
  forest: ParseForest;
  candidates: RankedParse[];
  selectedKey: string;
  truncated: boolean;
};
type LegacyToken = {
  type: string;
  _stringIMatched: string;
  start: number;
  length: number;
};
type DemoMode = ChartMode | "xml" | "language";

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

const programTokens: TokenDefinition[] = [
  [/\s+/, "", true],
  [/let(?![a-zA-Z0-9_])/i, "LET"],
  [/print(?![a-zA-Z0-9_])/i, "PRINT"],
  [/\^/, "^"],
  [/\(/, "("],
  [/\)/, ")"],
  [/\+/, "+"],
  [/-/, "-"],
  [/\*/, "*"],
  [/\//, "/"],
  [/=/, "="],
  [/;/, ";"],
  [/(?:\d+\.?\d*|\.\d+)/, "NUM_LIT"],
  [/[a-zA-Z_][a-zA-Z0-9_]*/, "IDENT"],
];

const terminal = (type: string): GrammarSymbol => ({ kind: "terminal", type });
const nonterminal = (type: string): GrammarSymbol => ({ kind: "nonterminal", type });

const booleanChartRules: ProductionRule[] = [
  { id: "true-literal", lhs: "BOOLEAN", rhs: [terminal("TRUE")] },
  { id: "false-literal", lhs: "BOOLEAN", rhs: [terminal("FALSE")] },
  { id: "variable", lhs: "BOOLEAN", rhs: [terminal("IDENT")] },
  {
    id: "not",
    lhs: "BOOLEAN",
    rhs: [terminal("!"), nonterminal("BOOLEAN")],
    operator: { symbol: "NOT", precedence: 30, associativity: "right" },
  },
  {
    id: "and",
    lhs: "BOOLEAN",
    rhs: [nonterminal("BOOLEAN"), terminal("&"), nonterminal("BOOLEAN")],
    operator: { symbol: "AND", precedence: 20, associativity: "left" },
  },
  {
    id: "xor",
    lhs: "BOOLEAN",
    rhs: [nonterminal("BOOLEAN"), terminal("^"), nonterminal("BOOLEAN")],
    operator: { symbol: "XOR", precedence: 15, associativity: "left" },
  },
  {
    id: "or",
    lhs: "BOOLEAN",
    rhs: [nonterminal("BOOLEAN"), terminal("|"), nonterminal("BOOLEAN")],
    operator: { symbol: "OR", precedence: 10, associativity: "left" },
  },
  {
    id: "group",
    lhs: "BOOLEAN",
    rhs: [terminal("("), nonterminal("BOOLEAN"), terminal(")")],
  },
];

const arithmeticChartRules: ProductionRule[] = [
  { id: "number", lhs: "NUMERIC", rhs: [terminal("NUM_LIT")] },
  {
    id: "group",
    lhs: "NUMERIC",
    rhs: [terminal("("), nonterminal("NUMERIC"), terminal(")")],
  },
  {
    id: "unary-positive",
    lhs: "NUMERIC",
    rhs: [terminal("+"), nonterminal("NUMERIC")],
    operator: { symbol: "+", precedence: 25, associativity: "right" },
  },
  {
    id: "unary-negative",
    lhs: "NUMERIC",
    rhs: [terminal("-"), nonterminal("NUMERIC")],
    operator: { symbol: "-", precedence: 25, associativity: "right" },
  },
  {
    id: "power",
    lhs: "NUMERIC",
    rhs: [nonterminal("NUMERIC"), terminal("^"), nonterminal("NUMERIC")],
    operator: { symbol: "^", precedence: 30, associativity: "right" },
  },
  {
    id: "multiply",
    lhs: "NUMERIC",
    rhs: [nonterminal("NUMERIC"), terminal("*"), nonterminal("NUMERIC")],
    operator: { symbol: "*", precedence: 20, associativity: "left" },
  },
  {
    id: "divide",
    lhs: "NUMERIC",
    rhs: [nonterminal("NUMERIC"), terminal("/"), nonterminal("NUMERIC")],
    operator: { symbol: "/", precedence: 20, associativity: "left" },
  },
  {
    id: "add",
    lhs: "NUMERIC",
    rhs: [nonterminal("NUMERIC"), terminal("+"), nonterminal("NUMERIC")],
    operator: { symbol: "+", precedence: 10, associativity: "left" },
  },
  {
    id: "subtract",
    lhs: "NUMERIC",
    rhs: [nonterminal("NUMERIC"), terminal("-"), nonterminal("NUMERIC")],
    operator: { symbol: "-", precedence: 10, associativity: "left" },
  },
];

const programChartRules: ProductionRule[] = [
  {
    id: "program-one-statement",
    lhs: "PROGRAM",
    rhs: [nonterminal("STATEMENT")],
  },
  {
    id: "program-append-statement",
    lhs: "PROGRAM",
    rhs: [nonterminal("PROGRAM"), nonterminal("STATEMENT")],
  },
  {
    id: "let-statement",
    lhs: "STATEMENT",
    rhs: [
      terminal("LET"),
      terminal("IDENT"),
      terminal("="),
      nonterminal("NUMERIC"),
      terminal(";"),
    ],
  },
  {
    id: "print-statement",
    lhs: "STATEMENT",
    rhs: [terminal("PRINT"), nonterminal("NUMERIC"), terminal(";")],
  },
  {
    id: "variable",
    lhs: "NUMERIC",
    rhs: [terminal("IDENT")],
  },
  ...arithmeticChartRules,
];

const modeDetails: Record<DemoMode, {
  title: string;
  badge: string;
  hint: string;
  samples: string[];
  sampleLabels: string[];
  answerLabel: string;
  grammarIntro: string;
  grammarChecks: string[];
}> = {
  language: {
    title: "Controlled English",
    badge: "EXPERIMENTAL",
    hint: "Compare how three small semantic models interpret the same sentence parses.",
    samples: [
      "John saw the man with the telescope.",
      "The astronomer observed the star with the telescope.",
      "Maya began the book.",
    ],
    sampleLabels: ["Two plausible readings", "Type pressure", "Book coercion"],
    answerLabel: "SELECTED READING",
    grammarIntro:
      "A deliberately small English fragment. The chart keeps both noun-phrase and verb-phrase attachments.",
    grammarChecks: [
      "The lexicon is hand-curated; this is not a general English parser.",
      "The semantic engines are prototypes and do not learn from a corpus.",
      "At most one prepositional phrase is interpreted in each sentence.",
    ],
  },
  boolean: {
    title: "Boolean expression",
    badge: "SPAN CHART",
    hint: "Choose a reading, then teach the scorer which one you prefer.",
    samples: [
      "true OR false AND false",
      "a AND b OR c",
      "((d AND c)) OR (NOT b AND a) AND (NOT d OR NOT a) AND (NOT c OR NOT b)",
    ],
    sampleLabels: ["Precedence", "Ambiguous logic", "Nested logic"],
    answerLabel: "EXPRESSION VALUE",
    grammarIntro: "Boolean expressions use one shared BOOLEAN nonterminal; precedence is scored after chart parsing.",
    grammarChecks: [
      "AND, XOR, and OR have decreasing conventional precedence; NOT binds most tightly.",
      "Boolean variable values are local to this page session.",
    ],
  },
  arithmetic: {
    title: "Arithmetic expression",
    badge: "SPAN CHART",
    hint: "Explore competing parses; choose a reading to update the scorer.",
    samples: [
      "1 + 2 * 3",
      "(8.5 + 3.5) / 4",
      "8 - 3 - 1",
    ],
    sampleLabels: ["Precedence", "Decimals", "Associativity"],
    answerLabel: "CALCULATED VALUE",
    grammarIntro: "Arithmetic expressions share one NUMERIC nonterminal; operator metadata guides the feature scorer.",
    grammarChecks: [
      "Power is right-associative; multiplication and division bind more tightly than addition and subtraction.",
      "The chart preserves alternative derivations before the scorer ranks them.",
    ],
  },
  xml: {
    title: "XML document",
    badge: "SPAN CHART",
    hint: "Explore this XML subset: nested tags, comments, text, and attributes.",
    samples: [
      '<!-- curated sample --><library><book genre="science">A &amp; B</book><book genre="poetry"/></library>',
      '<note mood="curious">Hello, parser!</note>',
    ],
    sampleLabels: ["Nested structure", "Simple element"],
    answerLabel: "DOCUMENT STATUS",
    grammarIntro: "A single XML-like root with recursive elements, mixed content, and optional attribute lists.",
    grammarChecks: [
      "The scanner accepts ASCII names, quoted attributes, comments, and predefined or numeric character references.",
      "Matching opening/closing names and duplicate attributes are checked after parsing.",
      "This subset does not support DTDs, namespaces, or declared entities.",
    ],
  },
  program: {
    title: "Tiny program",
    badge: "SPAN CHART",
    hint: "Use let to bind numbers and print to show results.",
    samples: [
      "let subtotal = 3 + 2 * 4;\nlet tax = subtotal / 10;\nprint subtotal + tax;",
      "let average = (8.5 + 3.5) / 4;\nprint average;",
      "let answer = 2 ^ 3 ^ 2;\nprint answer;",
    ],
    sampleLabels: ["Multi-step total", "Decimals", "Power ambiguity"],
    answerLabel: "PROGRAM OUTPUT",
    grammarIntro: "A straight-line language: programs are sequences of let and print statements.",
    grammarChecks: [
      "Statements execute in order; a variable must be declared before it is read.",
      "Names cannot be redeclared; each numeric expression keeps its chart alternatives.",
    ],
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
const maxEnumeratedParses = 64;
const chartScorers: Record<ChartMode, LinearFeatureScorer> = {
  boolean: new LinearFeatureScorer({
    "precedence-inversion": -4,
    "associativity-inversion": -1,
  }),
  arithmetic: new LinearFeatureScorer({
    "precedence-inversion": -4,
    "associativity-inversion": -1,
  }),
  program: new LinearFeatureScorer({
    "precedence-inversion": -4,
    "associativity-inversion": -1,
  }),
};
const chartUpdateCounts: Record<ChartMode, number> = {
  boolean: 0,
  arithmetic: 0,
  program: 0,
};
const initialCandidateDisplayCount = 5;
const maxDisplayedSpans = 80;
const maxDisplayedTokens = 300;
let currentMode: DemoMode = "language";
let activeChartResult: ActiveChartResult | null = null;
let activeLanguageResult: LanguageExperimentResult | null = null;
let currentLanguageEngine: LanguageEngine = "sLTN";
let selectedLanguageKey: string | null = null;
let renderedTree: ParseNode | null = null;
let showAllCandidates = false;
let semanticFeedbackEntries: SemanticFeedbackEntry[] = [];
let semanticFeedbackLoadError: string | null = null;

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing demo element: #${id}`);
  }
  return element as T;
}

function formatGrammar(rules: ProductionRule[]): string {
  const grouped = new Map<string, string[]>();
  for (const rule of rules) {
    const right = rule.rhs.map((symbol) => {
      if (symbol.kind === "nonterminal") return symbol.type;
      return /^[A-Z_]+$/.test(symbol.type)
        ? `<${symbol.type}>`
        : JSON.stringify(symbol.type);
    }).join(" ");
    const alternatives = grouped.get(rule.lhs) ?? [];
    alternatives.push(right);
    grouped.set(rule.lhs, alternatives);
  }
  return Array.from(grouped.entries())
    .map(([left, alternatives]) => `${left} ::= ${alternatives.join(" | ")}`)
    .join("\n");
}

function renderGrammarDetails(mode: DemoMode): void {
  const details = modeDetails[mode];
  const grammar = mode === "language"
    ? formatGrammar(naturalLanguageRules)
    : mode === "boolean"
      ? formatGrammar(booleanChartRules)
      : mode === "arithmetic"
        ? formatGrammar(arithmeticChartRules)
        : mode === "program"
          ? formatGrammar(programChartRules)
          : [
              "Document ::= Comment* Element Comment*",
              "Element ::= StartTag Content EndTag | StartTag EndTag | SelfClosingTag",
              "Content ::= (Text | Comment | Element)+",
              "StartTag ::= '<' Name Attribute* '>'",
              "EndTag ::= '</' Name '>'",
              "Attribute ::= Name '=' QuotedValue",
            ].join("\n");

  getElement<HTMLParagraphElement>("grammar-intro").textContent =
    details.grammarIntro;
  getElement<HTMLPreElement>("grammar-rules").textContent = grammar;
  const checks = getElement<HTMLUListElement>("grammar-checks");
  checks.replaceChildren();
  for (const note of details.grammarChecks) {
    const item = document.createElement("li");
    item.textContent = note;
    checks.append(item);
  }
}

function chartTokenDefinitions(mode: ChartMode): TokenDefinition[] {
  return mode === "boolean"
    ? booleanTokens
    : mode === "arithmetic"
      ? arithmeticTokens
      : programTokens;
}

function scanModeTokens(mode: DemoMode, source: string): ChartToken[] {
  if (mode === "xml") return scanXmlTokens(source);
  if (mode === "language") return scanNaturalLanguageTokens(source);
  const lexer = new Lexer(chartTokenDefinitions(mode));
  return toChartTokens(lexer.tokenize(source) as LegacyToken[]);
}

function tokenizationNote(mode: DemoMode): string {
  if (mode === "xml") {
    return "XML tag, attribute, comment, and text tokens. Whitespace outside the root element is ignored; whitespace inside text is preserved.";
  }
  if (mode === "language") {
    return "Words are classified by the controlled-English lexicon. Whitespace and one optional final period are validated but omitted from grammar tokens.";
  }
  if (mode === "boolean") {
    return "Whitespace is skipped. Word and symbolic operators share token types (for example, AND and && both become &).";
  }
  if (mode === "program") {
    return "Whitespace is skipped; keywords, identifiers, numeric literals, and punctuation become parser tokens.";
  }
  return "Whitespace is skipped; numeric literals and operators become parser tokens.";
}

function renderTokenization(): void {
  const mode = currentMode;
  const source = getElement<HTMLTextAreaElement>("statement").value;
  const output = getElement<HTMLDivElement>("tokenization-output");
  output.replaceChildren();
  getElement<HTMLParagraphElement>("tokenization-intro").textContent =
    tokenizationNote(mode);

  if (!source.length) {
    const empty = document.createElement("p");
    empty.className = "tokenization-empty";
    empty.textContent = "Enter input to inspect its token stream.";
    output.append(empty);
    return;
  }

  let tokens: ChartToken[];
  try {
    tokens = scanModeTokens(mode, source);
  } catch (caught) {
    const error = document.createElement("p");
    error.className = "tokenization-error";
    error.textContent = `Tokenization stops: ${
      caught instanceof Error ? caught.message : String(caught)
    }`;
    output.append(error);
    return;
  }

  const count = document.createElement("p");
  count.className = "tokenization-count";
  count.textContent = tokens.length > maxDisplayedTokens
    ? `${tokens.length} parser tokens · showing the first ${maxDisplayedTokens} · JavaScript input offsets`
    : `${tokens.length} parser token${tokens.length === 1 ? "" : "s"} · JavaScript input offsets`;
  output.append(count);
  if (tokens.length === 0) {
    const empty = document.createElement("p");
    empty.className = "tokenization-empty";
    empty.textContent = "No parser tokens were produced.";
    output.append(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "tokenization-table";
  const header = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const label of ["Type", "Text", "Input range"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headerRow.append(cell);
  }
  header.append(headerRow);
  const body = document.createElement("tbody");
  for (const token of tokens.slice(0, maxDisplayedTokens)) {
    const row = document.createElement("tr");
    const type = document.createElement("th");
    type.scope = "row";
    const typeCode = document.createElement("code");
    typeCode.textContent = token.type;
    type.append(typeCode);
    const text = document.createElement("td");
    const textCode = document.createElement("code");
    textCode.className = "tokenization-lexeme";
    textCode.textContent = token.text;
    text.append(textCode);
    const range = document.createElement("td");
    const rangeCode = document.createElement("code");
    rangeCode.textContent = `[${token.sourceStart}, ${token.sourceEnd})`;
    range.append(rangeCode);
    row.append(type, text, range);
    body.append(row);
  }
  table.append(header, body);
  output.append(table);
}

function toChartTokens(tokens: LegacyToken[]): ChartToken[] {
  return tokens.map((token) => ({
    type: token.type,
    text: token._stringIMatched,
    sourceStart: token.start,
    sourceEnd: token.start + token.length,
  }));
}

function isParseTreeChild(child: ParseTreeChild): child is ParseTree {
  return "ruleId" in child;
}

function getToken(tree: ParseTree): ChartToken {
  const token = tree.children.find((child) => !isParseTreeChild(child));
  if (!token || isParseTreeChild(token)) {
    throw new Error(`Missing token in ${tree.ruleId} parse.`);
  }
  return token;
}

function getParseChildren(
  tree: ParseTree,
  mode: "boolean" | "arithmetic",
  environment?: Map<string, number>,
): EvaluatedParse[] {
  return tree.children
    .filter(isParseTreeChild)
    .map((child) => evaluateChartTree(child, mode, environment));
}

function requireBoolean(value: unknown, ruleId: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`Expected a boolean child in ${ruleId}.`);
  }
  return value;
}

function requireNumber(value: unknown, ruleId: string): number {
  if (typeof value !== "number") {
    throw new Error(`Expected a numeric child in ${ruleId}.`);
  }
  return value;
}

function evaluateChartTree(
  tree: ParseTree,
  mode: "boolean" | "arithmetic",
  environment?: Map<string, number>,
): EvaluatedParse {
  const children = getParseChildren(tree, mode, environment);
  if (mode === "boolean") {
    switch (tree.ruleId) {
      case "true-literal":
        return { node: { name: "TRUE", value: true }, value: true, text: "TRUE" };
      case "false-literal":
        return { node: { name: "FALSE", value: false }, value: false, text: "FALSE" };
      case "variable": {
        const token = getToken(tree);
        if (state[token.text] === undefined) {
          state[token.text] = false;
        }
        const value = state[token.text];
        return { node: { name: token.text, value }, value, text: token.text };
      }
      case "group": {
        const child = children[0];
        if (!child) throw new Error("Missing expression inside parentheses.");
        return { ...child, text: `(${child.text})` };
      }
      case "not": {
        const child = children[0];
        if (!child) throw new Error("Missing expression after NOT.");
        const value = !requireBoolean(child.value, tree.ruleId);
        return {
          node: { name: "NOT", value, children: [child.node] },
          value,
          text: `NOT ${child.text}`,
        };
      }
      case "and":
      case "xor":
      case "or": {
        const left = children[0];
        const right = children[1];
        if (!left || !right) throw new Error(`Missing operand in ${tree.ruleId}.`);
        const leftValue = requireBoolean(left.value, tree.ruleId);
        const rightValue = requireBoolean(right.value, tree.ruleId);
        const operatorName = tree.ruleId.toUpperCase();
        const value = tree.ruleId === "and"
          ? leftValue && rightValue
          : tree.ruleId === "xor"
            ? leftValue !== rightValue
            : leftValue || rightValue;
        return {
          node: { name: operatorName, value, children: [left.node, right.node] },
          value,
          text: `(${left.text} ${operatorName} ${right.text})`,
        };
      }
      default:
        throw new Error(`Unknown boolean production: ${tree.ruleId}.`);
    }
  }

  switch (tree.ruleId) {
    case "number": {
      const token = getToken(tree);
      const value = Number.parseFloat(token.text);
      return { node: { name: token.text, value }, value, text: token.text };
    }
    case "variable": {
      const token = getToken(tree);
      const value = environment?.get(token.text);
      if (value === undefined) {
        throw new Error(`Variable "${token.text}" has not been declared.`);
      }
      return { node: { name: token.text, value }, value, text: token.text };
    }
    case "group": {
      const child = children[0];
      if (!child) throw new Error("Missing expression inside parentheses.");
      return { ...child, text: `(${child.text})` };
    }
    case "unary-positive":
    case "unary-negative": {
      const child = children[0];
      if (!child) throw new Error(`Missing operand for ${tree.operator?.symbol}.`);
      const operand = requireNumber(child.value, tree.ruleId);
      const value = tree.ruleId === "unary-negative" ? -operand : operand;
      const symbol = tree.operator?.symbol ?? "";
      return {
        node: { name: symbol, value, children: [child.node] },
        value,
        text: child.text.startsWith("(")
          ? `${symbol}${child.text}`
          : `(${symbol}${child.text})`,
      };
    }
    case "power":
    case "multiply":
    case "divide":
    case "add":
    case "subtract": {
      const left = children[0];
      const right = children[1];
      if (!left || !right) throw new Error(`Missing operand in ${tree.ruleId}.`);
      const leftValue = requireNumber(left.value, tree.ruleId);
      const rightValue = requireNumber(right.value, tree.ruleId);
      const symbol = tree.operator?.symbol ?? "";
      const value = tree.ruleId === "power"
        ? Math.pow(leftValue, rightValue)
        : tree.ruleId === "multiply"
          ? leftValue * rightValue
          : tree.ruleId === "divide"
            ? leftValue / rightValue
            : tree.ruleId === "add"
              ? leftValue + rightValue
              : leftValue - rightValue;
      return {
        node: { name: symbol, value, children: [left.node, right.node] },
        value,
        text: `(${left.text} ${symbol} ${right.text})`,
      };
    }
    default:
      throw new Error(`Unknown arithmetic production: ${tree.ruleId}.`);
  }
}

function getDirectParseTree(tree: ParseTree, type: string): ParseTree | undefined {
  return tree.children.find(
    (child): child is ParseTree =>
      isParseTreeChild(child) && child.type === type,
  );
}

function getDirectToken(tree: ParseTree, type: string): ChartToken | undefined {
  return tree.children.find(
    (child): child is ChartToken =>
      !isParseTreeChild(child) && child.type === type,
  );
}

type ProgramEvaluation = {
  nodes: ParseNode[];
  outputs: number[];
  lines: string[];
};

function evaluateProgramTree(tree: ParseTree): EvaluatedParse {
  const environment = new Map<string, number>();

  const evaluateStatement = (statement: ParseTree): ProgramEvaluation => {
    const expressionTree = getDirectParseTree(statement, "NUMERIC");
    if (!expressionTree) {
      throw new Error(`Missing expression in ${statement.ruleId}.`);
    }
    const expression = evaluateChartTree(expressionTree, "arithmetic", environment);

    if (statement.ruleId === "let-statement") {
      const name = getDirectToken(statement, "IDENT");
      if (!name) {
        throw new Error("Missing variable name in let statement.");
      }
      if (environment.has(name.text)) {
        throw new Error(`Variable "${name.text}" is already declared.`);
      }
      const value = requireNumber(expression.value, statement.ruleId);
      environment.set(name.text, value);
      return {
        nodes: [{ name: `let ${name.text}`, value, children: [expression.node] }],
        outputs: [],
        lines: [`let ${name.text} = ${expression.text};`],
      };
    }

    if (statement.ruleId === "print-statement") {
      const value = requireNumber(expression.value, statement.ruleId);
      return {
        nodes: [{ name: "print", value, children: [expression.node] }],
        outputs: [value],
        lines: [`print ${expression.text};`],
      };
    }

    throw new Error(`Unknown statement production: ${statement.ruleId}.`);
  };

  const evaluateProgram = (program: ParseTree): ProgramEvaluation => {
    if (program.ruleId === "program-one-statement") {
      const statement = getDirectParseTree(program, "STATEMENT");
      if (!statement) {
        throw new Error("Missing statement in program.");
      }
      return evaluateStatement(statement);
    }

    if (program.ruleId === "program-append-statement") {
      const previous = getDirectParseTree(program, "PROGRAM");
      const statement = getDirectParseTree(program, "STATEMENT");
      if (!previous || !statement) {
        throw new Error("Malformed program sequence.");
      }
      const earlier = evaluateProgram(previous);
      const current = evaluateStatement(statement);
      return {
        nodes: [...earlier.nodes, ...current.nodes],
        outputs: [...earlier.outputs, ...current.outputs],
        lines: [...earlier.lines, ...current.lines],
      };
    }

    throw new Error(`Unknown program production: ${program.ruleId}.`);
  };

  const result = evaluateProgram(tree);
  return {
    node: { name: "PROGRAM", children: result.nodes },
    value: result.outputs,
    text: result.lines.join("\n"),
  };
}

function parseTreeKey(tree: ParseTree): string {
  const children = tree.children.map((child) =>
    isParseTreeChild(child)
      ? parseTreeKey(child)
      : `${child.type}@${child.sourceStart}:${child.sourceEnd}`
  );
  return `${tree.ruleId}@${tree.start}:${tree.end}[${children.join(",")}]`;
}

export function runChart(mode: ChartMode, statement: string): ActiveChartResult {
  if (mode === "boolean") {
    collectVariables(statement);
  }
  const rules = mode === "boolean"
    ? booleanChartRules
    : mode === "arithmetic"
      ? arithmeticChartRules
      : programChartRules;
  const rootType = mode === "boolean"
    ? "BOOLEAN"
    : mode === "arithmetic"
      ? "NUMERIC"
      : "PROGRAM";
  const tokens = scanModeTokens(mode, statement);
  const forest = new ChartParser(rules).parse(tokens, rootType);
  const enumeration = enumerateParses(forest.root, maxEnumeratedParses);
  const scorer = chartScorers[mode];
  const candidates = enumeration.parses
    .map((tree): RankedParse => {
      const features = scorer.features(tree);
      return {
        key: parseTreeKey(tree),
        tree,
        features,
        score: scorer.score(features),
        evaluated: mode === "program"
          ? evaluateProgramTree(tree)
          : evaluateChartTree(tree, mode),
      };
    })
    .sort((left, right) => right.score - left.score || left.key.localeCompare(right.key));
  const first = candidates[0];
  if (!first) {
    throw new Error("The chart parser found no complete interpretation.");
  }
  return {
    mode,
    forest,
    candidates,
    selectedKey: first.key,
    truncated: enumeration.truncated,
  };
}

function runXml(statement: string): ReturnType<typeof parseXmlDocument> {
  return parseXmlDocument(statement);
}

function showError(message: string): void {
  activeChartResult = null;
  renderedTree = null;
  getElement<HTMLButtonElement>("open-tree-window").disabled = true;
  getElement<HTMLElement>("tree-window-status").textContent = "";
  const error = getElement<HTMLDivElement>("error-message");
  error.textContent = message;
  error.hidden = false;
  getElement<HTMLElement>("language-explorer").hidden = true;
  getElement<HTMLDivElement>("chart-inspector").hidden = true;
  getElement<HTMLDivElement>("tree-container").replaceChildren();
  getElement<HTMLElement>("answer-value").textContent = "—";
  getElement<HTMLElement>("answer-detail").textContent = "Fix the input and try again.";
  getElement<HTMLDivElement>("answer-card").classList.add("has-error");
  getElement<HTMLDivElement>("answer-card").classList.remove("is-true", "is-false");
}

function getSelectedCandidate(result: ActiveChartResult): RankedParse {
  const selected = result.candidates.find(
    (candidate) => candidate.key === result.selectedKey,
  );
  if (!selected) {
    throw new Error("The selected parse is no longer available.");
  }
  return selected;
}

function renderSelectedCandidate(
  result: ActiveChartResult,
  candidate: RankedParse,
): void {
  renderEvaluation(candidate.evaluated.node, candidate.evaluated.value, result.mode);
}

function renderScoringDetails(
  result: ActiveChartResult,
  selected: RankedParse,
): void {
  const weights = chartScorers[result.mode].getWeights();
  const weightList = getElement<HTMLUListElement>("scorer-weights");
  weightList.replaceChildren();
  const weightEntries = Object.entries(weights).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  for (const [feature, weight] of weightEntries) {
    const item = document.createElement("li");
    const name = document.createElement("code");
    name.textContent = feature;
    const value = document.createElement("span");
    value.textContent = weight.toFixed(2);
    item.append(name, value);
    weightList.append(item);
  }
  if (weightEntries.length === 0) {
    const item = document.createElement("li");
    item.textContent = "No feature weights yet.";
    weightList.append(item);
  }

  const evidence = Object.entries(selected.features)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([feature, value]) => `${feature}: ${value}`)
    .join(" · ");
  getElement<HTMLParagraphElement>("score-evidence").textContent =
    evidence || "This parse has no active scoring features.";
}

function renderSpanChart(forest: ParseForest): void {
  const spans = new Map<
    string,
    { start: number; end: number; types: Array<{ type: string; alternatives: number }> }
  >();
  for (const node of forest.nodes) {
    const key = `${node.start}:${node.end}`;
    const span = spans.get(key) ?? {
      start: node.start,
      end: node.end,
      types: [],
    };
    span.types.push({ type: node.type, alternatives: node.alternatives.length });
    spans.set(key, span);
  }

  const entries = Array.from(spans.values()).sort(
    (left, right) => left.start - right.start || left.end - right.end,
  );
  const alternativeCount = forest.nodes.reduce(
    (total, node) => total + node.alternatives.length,
    0,
  );
  getElement<HTMLParagraphElement>("chart-span-summary").textContent =
    `${forest.tokens.length} tokens · ${entries.length} populated spans · ${alternativeCount} packed alternatives${entries.length > maxDisplayedSpans ? `; showing ${maxDisplayedSpans}` : ""}.`;
  getElement<HTMLParagraphElement>("chart-token-sequence").textContent =
    forest.tokens.map((token, index) => `${index}: ${token.text}`).join("   ");

  const container = getElement<HTMLDivElement>("chart-spans");
  container.replaceChildren();
  for (const span of entries.slice(0, maxDisplayedSpans)) {
    const cell = document.createElement("div");
    cell.className = "chart-span";
    const range = document.createElement("code");
    range.textContent = `[${span.start}, ${span.end})`;
    const types = document.createElement("span");
    types.textContent = span.types
      .map(({ type, alternatives }) =>
        `${type} · ${alternatives} ${alternatives === 1 ? "derivation" : "derivations"}`
      )
      .join("  |  ");
    cell.append(range, types);
    container.append(cell);
  }
}

function renderChartInspector(result: ActiveChartResult): void {
  getElement<HTMLElement>("language-explorer").hidden = true;
  const inspector = getElement<HTMLDivElement>("chart-inspector");
  inspector.hidden = false;
  getElement<HTMLHeadingElement>("chart-heading-title").textContent =
    "Possible readings";
  getElement<HTMLSpanElement>("chart-badge").textContent = "PACKED CHART";
  getElement<HTMLDivElement>("parse-candidates").hidden = false;
  getElement<HTMLDivElement>("learning-row").hidden = false;
  getElement<HTMLDetailsElement>("scoring-details").hidden = false;
  getElement<HTMLDetailsElement>("span-details").hidden = false;
  const summary = getElement<HTMLParagraphElement>("chart-summary");
  const visibleCandidates = showAllCandidates
    ? result.candidates
    : result.candidates.slice(0, initialCandidateDisplayCount);
  const displaySummary = `Showing ${visibleCandidates.length} of ${result.candidates.length} ranked parse${result.candidates.length === 1 ? "" : "s"}.`;
  summary.textContent = result.truncated
    ? `${displaySummary} More derivations were omitted to keep the preview responsive.`
    : displaySummary;

  const list = getElement<HTMLDivElement>("parse-candidates");
  list.replaceChildren();
  for (const [index, candidate] of visibleCandidates.entries()) {
    const card = document.createElement("article");
    const selected = candidate.key === result.selectedKey;
    card.className = `parse-candidate${selected ? " is-selected" : ""}`;

    const choose = document.createElement("button");
    choose.className = "parse-candidate-select";
    choose.type = "button";
    choose.setAttribute("aria-pressed", String(selected));
    const label = document.createElement("span");
    label.className = "parse-candidate-label";
    label.textContent = `READING ${index + 1}`;
    const expression = document.createElement("code");
    expression.className = "parse-candidate-expression";
    expression.textContent = candidate.evaluated.text;
    const score = document.createElement("span");
    score.className = "parse-candidate-score";
    score.textContent = `score ${candidate.score.toFixed(2)}`;
    choose.append(label, expression, score);
    choose.addEventListener("click", () => {
      result.selectedKey = candidate.key;
      renderChartInspector(result);
      renderSelectedCandidate(result, candidate);
    });

    const signals = document.createElement("p");
    signals.className = "parse-candidate-signals";
    signals.textContent = Object.entries(candidate.features)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([feature, value]) => `${feature} × ${value}`)
      .join(" · ") || "No active features";

    const teach = document.createElement("button");
    teach.className = "parse-candidate-teach";
    teach.type = "button";
    teach.textContent = "Teach scorer this reading";
    teach.disabled = result.candidates.length < 2;
    teach.addEventListener("click", () => teachCandidate(result, candidate.key));

    card.append(choose, signals, teach);
    list.append(card);
  }
  const showMore = getElement<HTMLButtonElement>("show-more-parses");
  showMore.hidden = result.candidates.length <= initialCandidateDisplayCount;
  showMore.textContent = showAllCandidates
    ? "Show fewer readings"
    : `Show ${result.candidates.length - initialCandidateDisplayCount} more readings`;

  const selected = getSelectedCandidate(result);
  renderSpanChart(result.forest);
  renderScoringDetails(result, selected);
  getElement<HTMLButtonElement>("undo-learning").disabled =
    chartUpdateCounts[result.mode] === 0;
}

function renderXmlChartInspector(forest: ParseForest): void {
  getElement<HTMLElement>("language-explorer").hidden = true;
  getElement<HTMLDivElement>("chart-inspector").hidden = false;
  getElement<HTMLHeadingElement>("chart-heading-title").textContent =
    "XML structure";
  getElement<HTMLSpanElement>("chart-badge").textContent = "XML SUBSET";
  getElement<HTMLParagraphElement>("chart-summary").textContent =
    "The span chart builds the structure; tag names and duplicate attributes are checked as constraints.";
  const candidates = getElement<HTMLDivElement>("parse-candidates");
  candidates.replaceChildren();
  candidates.hidden = true;
  getElement<HTMLButtonElement>("show-more-parses").hidden = true;
  getElement<HTMLDivElement>("learning-row").hidden = true;
  getElement<HTMLDetailsElement>("scoring-details").hidden = true;
  getElement<HTMLDetailsElement>("span-details").hidden = false;
  renderSpanChart(forest);
}

function parseTreeToNode(tree: ParseTree): ParseNode {
  return {
    name: tree.type,
    children: tree.children.map((child) =>
      isParseTreeChild(child)
        ? parseTreeToNode(child)
        : { name: child.type, value: child.text }
    ),
  };
}

function languageScoreLabel(engine: LanguageEngine, score: number): string {
  if (engine === "sLTN") return `${Math.round(score * 100)}% satisfaction`;
  if (engine === "XGBoost") return `margin ${score.toFixed(2)}`;
  return score >= 1 ? "well typed" : "type mismatch";
}

function renderLanguageCandidate(
  result: LanguageExperimentResult,
  candidate: LanguageCandidate,
): void {
  selectedLanguageKey = candidate.key;
  getElement<HTMLElement>("answer-label").textContent =
    `SELECTED READING · ${result.candidates.findIndex(({ key }) => key === candidate.key) + 1} OF ${result.candidates.length}`;
  getElement<HTMLElement>("answer-value").textContent =
    languageScoreLabel(currentLanguageEngine, candidate.score);
  getElement<HTMLElement>("answer-detail").textContent =
    candidate.interpretation;
  getElement<HTMLDivElement>("answer-card").classList.remove(
    "has-error",
    "is-true",
    "is-false",
  );
  renderTree(parseTreeToNode(candidate.tree));
  renderLanguageCandidates(result);
}

function updateSemanticProbabilityTotal(): boolean {
  const npInput = getElement<HTMLInputElement>("np-probability");
  const vpInput = getElement<HTMLInputElement>("vp-probability");
  const total = getElement<HTMLParagraphElement>("semantic-probability-total");
  const saveButton = getElement<HTMLButtonElement>("save-semantic-feedback");
  const values = [npInput.value, vpInput.value].map((value) =>
    value.trim() === "" ? Number.NaN : Number(value)
  );
  const valid = values.every((value) =>
    Number.isInteger(value) && value >= 0 && value <= 100
  );
  if (!valid) {
    total.textContent = "Enter whole percentages from 0 to 100.";
    total.classList.add("is-invalid");
    saveButton.disabled = true;
    return false;
  }
  const sum = values[0] + values[1];
  total.textContent = sum === 100
    ? "Total: 100%"
    : `Total: ${sum}% — probabilities must sum to 100%.`;
  total.classList.toggle("is-invalid", sum !== 100);
  saveButton.disabled = sum !== 100 || semanticFeedbackLoadError !== null;
  return sum === 100;
}

function renderSemanticFeedback(result: LanguageExperimentResult): void {
  const panel = getElement<HTMLElement>("semantic-feedback-panel");
  const attachments = new Set(
    result.candidates.map((candidate) => candidate.attachment),
  );
  panel.hidden = !attachments.has("NP") || !attachments.has("VP");
  if (panel.hidden) return;

  getElement<HTMLParagraphElement>("semantic-feedback-count").textContent =
    `${semanticFeedbackEntries.length} judgment${semanticFeedbackEntries.length === 1 ? "" : "s"} saved in this browser only. Export the archive to analyze it offline.`;
  getElement<HTMLButtonElement>("export-semantic-feedback").disabled =
    semanticFeedbackEntries.length === 0;
  const status = getElement<HTMLParagraphElement>("semantic-feedback-status");
  if (semanticFeedbackLoadError) {
    status.textContent = semanticFeedbackLoadError;
  }
  updateSemanticProbabilityTotal();
}

function parseRuleIds(tree: ParseTree): string[] {
  const result = [tree.ruleId];
  for (const child of tree.children) {
    if (isParseTreeChild(child)) result.push(...parseRuleIds(child));
  }
  return result;
}

function saveCurrentSemanticFeedback(): void {
  const status = getElement<HTMLParagraphElement>("semantic-feedback-status");
  if (semanticFeedbackLoadError) {
    status.textContent = semanticFeedbackLoadError;
    return;
  }
  if (!activeLanguageResult || !updateSemanticProbabilityTotal()) {
    status.textContent = "Enter NP and VP probabilities that sum to 100% before saving.";
    return;
  }

  const npCandidate = activeLanguageResult.candidates.find(
    (candidate) => candidate.attachment === "NP",
  );
  const vpCandidate = activeLanguageResult.candidates.find(
    (candidate) => candidate.attachment === "VP",
  );
  if (!npCandidate || !vpCandidate) {
    status.textContent = "This result no longer has one NP and one VP reading to annotate.";
    return;
  }

  const entry: SemanticFeedbackEntry = {
    id: crypto.randomUUID(),
    sentence: getElement<HTMLTextAreaElement>("statement").value.trim(),
    context: getElement<HTMLTextAreaElement>("semantic-context").value.trim(),
    recordedAt: new Date().toISOString(),
    engine: currentLanguageEngine,
    candidates: [
      {
        attachment: "NP",
        reading: npCandidate.reading,
        interpretation: npCandidate.interpretation,
        engineScore: npCandidate.score,
        parseRules: parseRuleIds(npCandidate.tree),
      },
      {
        attachment: "VP",
        reading: vpCandidate.reading,
        interpretation: vpCandidate.interpretation,
        engineScore: vpCandidate.score,
        parseRules: parseRuleIds(vpCandidate.tree),
      },
    ],
    posteriorProbabilities: {
      NP: Number(getElement<HTMLInputElement>("np-probability").value),
      VP: Number(getElement<HTMLInputElement>("vp-probability").value),
    },
  };
  try {
    semanticFeedbackEntries = saveSemanticFeedback(window.localStorage, entry);
    getElement<HTMLParagraphElement>("semantic-feedback-count").textContent =
      `${semanticFeedbackEntries.length} judgment${semanticFeedbackEntries.length === 1 ? "" : "s"} saved in this browser only. Export the archive to analyze it offline.`;
    getElement<HTMLButtonElement>("export-semantic-feedback").disabled = false;
    status.textContent = `Saved ${entry.posteriorProbabilities.NP}% NP / ${entry.posteriorProbabilities.VP}% VP as a local judgment.`;
  } catch (error) {
    status.textContent = `Could not save the local judgment: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

function exportSemanticFeedback(): void {
  const status = getElement<HTMLParagraphElement>("semantic-feedback-status");
  if (semanticFeedbackEntries.length === 0) {
    status.textContent = "There are no local judgments to export.";
    return;
  }
  try {
    const blob = new Blob(
      [serializeSemanticFeedback(semanticFeedbackEntries)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "candiru-local-semantic-feedback.v1.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    status.textContent = `Exported ${semanticFeedbackEntries.length} local judgment${semanticFeedbackEntries.length === 1 ? "" : "s"}.`;
  } catch (error) {
    status.textContent = `Could not export the local archive: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

function renderLanguageCandidates(result: LanguageExperimentResult): void {
  const explorer = getElement<HTMLElement>("language-explorer");
  explorer.hidden = false;
  const description = describeLanguageEngine(currentLanguageEngine);
  getElement<HTMLParagraphElement>("language-engine-detail").textContent =
    description.detail;
  getElement<HTMLParagraphElement>("language-engine-caveat").textContent =
    description.caveat;

  const list = getElement<HTMLDivElement>("language-candidates");
  list.replaceChildren();
  for (const [index, candidate] of result.candidates.entries()) {
    const selected = candidate.key === selectedLanguageKey;
    const card = document.createElement("article");
    card.className = `language-candidate${selected ? " is-selected" : ""}`;
    const choose = document.createElement("button");
    choose.className = "language-candidate-select";
    choose.type = "button";
    choose.setAttribute("aria-pressed", String(selected));
    const expression = document.createElement("code");
    expression.className = "language-candidate-expression";
    expression.textContent = `READING ${index + 1}: ${candidate.reading}`;
    const score = document.createElement("span");
    score.className = "language-candidate-score";
    score.textContent = languageScoreLabel(currentLanguageEngine, candidate.score);
    choose.append(expression, score);
    choose.addEventListener("click", () => renderLanguageCandidate(result, candidate));
    const meaning = document.createElement("p");
    meaning.className = "language-candidate-meaning";
    meaning.textContent = candidate.interpretation;
    const evidence = document.createElement("ul");
    evidence.className = "language-candidate-evidence";
    for (const itemText of candidate.evidence) {
      const item = document.createElement("li");
      item.textContent = itemText;
      evidence.append(item);
    }
    card.append(choose, meaning, evidence);
    list.append(card);
  }
  renderSemanticFeedback(result);
}

function renderLanguageInspector(result: LanguageExperimentResult): void {
  const chartInspector = getElement<HTMLDivElement>("chart-inspector");
  chartInspector.hidden = false;
  getElement<HTMLHeadingElement>("chart-heading-title").textContent =
    "Shared sentence chart";
  getElement<HTMLSpanElement>("chart-badge").textContent = "PACKED FOREST";
  getElement<HTMLDivElement>("parse-candidates").hidden = true;
  getElement<HTMLButtonElement>("show-more-parses").hidden = true;
  getElement<HTMLDivElement>("learning-row").hidden = true;
  getElement<HTMLDetailsElement>("scoring-details").hidden = true;
  getElement<HTMLDetailsElement>("span-details").hidden = false;
  renderSpanChart(result.forest);
  getElement<HTMLParagraphElement>("chart-summary").textContent =
    `${result.candidates.length} complete parse${result.candidates.length === 1 ? "" : "s"}; changing engines changes semantic scores, not the shared chart.`;
}

function runLanguageDemo(statement: string): void {
  const result = parseNaturalLanguage(statement, currentLanguageEngine);
  activeLanguageResult = result;
  const first = result.candidates[0];
  if (!first) {
    throw new Error("The sentence chart has no complete reading.");
  }
  if (!result.candidates.some(({ key }) => key === selectedLanguageKey)) {
    selectedLanguageKey = first.key;
  }
  renderLanguageInspector(result);
  const selected = result.candidates.find(({ key }) => key === selectedLanguageKey);
  if (!selected) {
    throw new Error("The selected sentence reading is no longer available.");
  }
  renderLanguageCandidate(result, selected);
}

function teachCandidate(result: ActiveChartResult, candidateKey: string): void {
  const preferred = result.candidates.find((candidate) => candidate.key === candidateKey);
  const rejected = result.candidates.find((candidate) => candidate.key !== candidateKey);
  if (!preferred || !rejected) {
    return;
  }

  const scorer = chartScorers[result.mode];
  chartUpdateCounts[result.mode] += 1;
  let update: PreferenceUpdate;
  try {
    update = scorer.learnPreference(preferred.features, rejected.features);
  } catch (caught) {
    chartUpdateCounts[result.mode] -= 1;
    if (
      caught instanceof Error &&
      caught.message === "These parses have no distinguishing features to learn."
    ) {
      getElement<HTMLElement>("learning-status").textContent =
        "These parses have identical features, so this scorer cannot learn the distinction yet.";
      return;
    }
    throw caught;
  }

  for (const candidate of result.candidates) {
    candidate.score = scorer.score(candidate.features);
  }
  result.candidates.sort(
    (left, right) => right.score - left.score || left.key.localeCompare(right.key),
  );
  result.selectedKey = preferred.key;
  const deltaSummary = Object.entries(update.weightDeltas)
    .map(([feature, delta]) => `${feature} ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}`)
    .join(", ");
  getElement<HTMLElement>("learning-status").textContent =
    `Weight update: ${deltaSummary}. Preferred/rejected scores: ${update.preferredScoreAfter.toFixed(2)} / ${update.rejectedScoreAfter.toFixed(2)}.`;
  renderChartInspector(result);
  renderSelectedCandidate(result, preferred);
}

function undoLearning(): void {
  if (!activeChartResult) {
    return;
  }
  const scorer = chartScorers[activeChartResult.mode];
  if (!scorer.undoLastUpdate()) {
    getElement<HTMLElement>("learning-status").textContent =
      "There are no preference updates to undo.";
    return;
  }
  chartUpdateCounts[activeChartResult.mode] -= 1;
  for (const candidate of activeChartResult.candidates) {
    candidate.score = scorer.score(candidate.features);
  }
  activeChartResult.candidates.sort(
    (left, right) => right.score - left.score || left.key.localeCompare(right.key),
  );
  getElement<HTMLElement>("learning-status").textContent =
    "Undid the most recent preference update.";
  renderChartInspector(activeChartResult);
  renderSelectedCandidate(activeChartResult, getSelectedCandidate(activeChartResult));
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

function renderEvaluation(
  tree: ParseNode,
  value: unknown,
  mode: DemoMode,
): void {
  getElement<HTMLElement>("answer-label").textContent = modeDetails[mode].answerLabel;
  getElement<HTMLElement>("answer-value").textContent =
    mode === "xml" ? "PARSED" : formatValue(value);
  const variables = mode === "boolean"
    ? collectVariables(getElement<HTMLTextAreaElement>("statement").value)
    : {};
  getElement<HTMLElement>("answer-detail").textContent = mode === "xml"
    ? "Elements, quoted attributes, text, comments, and predefined/numeric character references are supported."
    : mode === "boolean"
      ? `Evaluated with ${Object.keys(variables).length} variable${Object.keys(variables).length === 1 ? "" : "s"}.`
      : mode === "program"
        ? "Statements execute from top to bottom; printed values are shown."
        : "Calculated from the selected parse tree.";
  getElement<HTMLDivElement>("answer-card").classList.toggle(
    "is-true",
    value === true,
  );
  getElement<HTMLDivElement>("answer-card").classList.toggle(
    "is-false",
    value === false,
  );
  renderTree(tree);
}

function evaluate(): void {
  const statement = getElement<HTMLTextAreaElement>("statement").value;
  if (!statement.trim()) {
    showError("Enter an expression or document to parse.");
    return;
  }

  const error = getElement<HTMLDivElement>("error-message");
  error.hidden = true;
  error.textContent = "";
  getElement<HTMLDivElement>("answer-card").classList.remove("has-error");
  getElement<HTMLElement>("answer-label").textContent = modeDetails[currentMode].answerLabel;
  getElement<HTMLElement>("learning-status").textContent =
    currentMode !== "xml" && currentMode !== "language" &&
        chartUpdateCounts[currentMode] > 0
      ? `${chartUpdateCounts[currentMode]} preference update${chartUpdateCounts[currentMode] === 1 ? "" : "s"} retained for this session.`
      : "Choose a reading, then teach the scorer what you prefer.";

  try {
    if (currentMode === "language") {
      activeChartResult = null;
      runLanguageDemo(statement);
    } else if (currentMode === "xml") {
      activeChartResult = null;
      const result = runXml(statement);
      renderXmlChartInspector(result.forest);
      renderEvaluation(result.tree, undefined, "xml");
    } else {
      showAllCandidates = false;
      const result = runChart(currentMode, statement);
      activeChartResult = result;
      const selected = getSelectedCandidate(result);
      renderChartInspector(result);
      renderSelectedCandidate(result, selected);
    }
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
  renderedTree = tree;
  getElement<HTMLButtonElement>("open-tree-window").disabled = false;
  getElement<HTMLElement>("tree-window-status").textContent = "";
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
  getElement<HTMLLabelElement>("statement-label").textContent =
    mode === "language" ? "Controlled-English sentence" :
      mode === "xml" ? "XML document to parse" :
        mode === "program" ? "Program to run" : "Expression to parse";
  getElement<HTMLElement>("run-button-label").textContent =
    mode === "language" ? "Explore readings" :
      mode === "xml" ? "Parse XML" :
        mode === "program" ? "Run program" : "Parse expression";
  renderGrammarDetails(mode);
  getElement<HTMLTextAreaElement>("statement").value = details.samples[0];
  renderTokenization();
  document.querySelectorAll<HTMLButtonElement>(".sample-button").forEach((button, index) => {
    button.textContent = details.sampleLabels[index] ?? "Sample";
    button.hidden = index >= details.samples.length;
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
  try {
    semanticFeedbackEntries = loadSemanticFeedback(window.localStorage);
  } catch (error) {
    semanticFeedbackLoadError = `Could not read the local feedback archive: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
  getElement<HTMLButtonElement>("run-button").addEventListener("click", evaluate);
  getElement<HTMLButtonElement>("open-tree-window").addEventListener("click", () => {
    if (!renderedTree) return;
    const opened = openInteractiveTreeWindow(renderedTree);
    getElement<HTMLElement>("tree-window-status").textContent = opened
      ? ""
      : "Allow pop-ups to open the interactive tree in a separate window.";
  });
  getElement<HTMLButtonElement>("undo-learning").addEventListener("click", undoLearning);
  getElement<HTMLButtonElement>("save-semantic-feedback").addEventListener(
    "click",
    saveCurrentSemanticFeedback,
  );
  getElement<HTMLButtonElement>("export-semantic-feedback").addEventListener(
    "click",
    exportSemanticFeedback,
  );
  getElement<HTMLInputElement>("np-probability").addEventListener(
    "input",
    updateSemanticProbabilityTotal,
  );
  getElement<HTMLInputElement>("vp-probability").addEventListener(
    "input",
    updateSemanticProbabilityTotal,
  );
  getElement<HTMLButtonElement>("show-more-parses").addEventListener("click", () => {
    if (!activeChartResult) return;
    showAllCandidates = !showAllCandidates;
    renderChartInspector(activeChartResult);
  });
  getElement<HTMLSelectElement>("language-engine").addEventListener("change", (event) => {
    const engine = (event.currentTarget as HTMLSelectElement).value as LanguageEngine;
    if (engine !== "sLTN" && engine !== "XGBoost" && engine !== "FGA") {
      throw new Error(`Unknown natural-language engine: ${engine}.`);
    }
    currentLanguageEngine = engine;
    if (currentMode === "language") evaluate();
  });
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
        renderTokenization();
        renderVariables();
        evaluate();
      }
    });
  });
  getElement<HTMLTextAreaElement>("statement").addEventListener("input", () => {
    renderVariables();
    renderTokenization();
  });
  changeMode("language");
}
