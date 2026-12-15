/**
 * A small span-based chart parser. The chart shares each symbol/span node
 * across all derivations, so ambiguity is stored compactly rather than
 * resolved during parsing. Parse-tree enumeration and scoring are separate
 * operations below.
 */

export interface ChartToken {
  type: string;
  text: string;
  /** Half-open character offsets in the original input. */
  sourceStart: number;
  sourceEnd: number;
}

/** A terminal is matched against an input token; a nonterminal against a chart span. */
export type GrammarSymbol =
  | { kind: "terminal"; type: string }
  | { kind: "nonterminal"; type: string };

/** Operator data is metadata for scoring; it does not change grammar matching. */
export interface OperatorMetadata {
  symbol: string;
  precedence: number;
  associativity: "left" | "right" | "none";
}

/** One production in the context-free grammar. Rule ids identify derivations. */
export interface ProductionRule {
  id: string;
  lhs: string;
  rhs: GrammarSymbol[];
  operator?: OperatorMetadata;
}

export type ForestChild = ForestNode | ChartToken;

export interface Derivation {
  ruleId: string;
  children: ForestChild[];
  operator?: OperatorMetadata;
}

export interface ForestNode {
  id: string;
  type: string;
  /** Half-open token offsets in the input token array. */
  start: number;
  end: number;
  alternatives: Derivation[];
}

export interface ParseForest {
  tokens: ChartToken[];
  nodes: ForestNode[];
  root: ForestNode;
}

export type ParseTreeChild = ParseTree | ChartToken;

export interface ParseTree {
  type: string;
  ruleId: string;
  /** Half-open token offsets in the input token array. */
  start: number;
  end: number;
  children: ParseTreeChild[];
  operator?: OperatorMetadata;
}

export interface ParseEnumeration {
  parses: ParseTree[];
  truncated: boolean;
}

export interface PreferenceUpdate {
  preferredFeatures: Record<string, number>;
  rejectedFeatures: Record<string, number>;
  weightDeltas: Record<string, number>;
  preferredScoreBefore: number;
  rejectedScoreBefore: number;
  preferredScoreAfter: number;
  rejectedScoreAfter: number;
}

const isForestNode = (child: ForestChild): child is ForestNode =>
  "alternatives" in child;

const isParseTree = (child: ParseTreeChild): child is ParseTree =>
  "ruleId" in child;

// NUL separators make the symbol and numeric span components unambiguous.
const spanKey = (type: string, start: number, end: number): string =>
  `${type}\u0000${start}\u0000${end}`;

/**
 * Builds a packed parse forest for a fixed input and grammar. Each chart node
 * represents one nonterminal over one half-open token span; alternatives on
 * that node preserve the competing ways to derive the same span.
 */
export class ChartParser {
  private readonly rules: ProductionRule[];

  constructor(rules: ProductionRule[]) {
    if (rules.length === 0) {
      throw new Error("A chart parser requires at least one production rule.");
    }

    const ruleIds = new Set<string>();
    for (const rule of rules) {
      if (ruleIds.has(rule.id)) {
        throw new Error(`Duplicate production rule id: ${rule.id}`);
      }
      if (rule.rhs.length === 0) {
        throw new Error(`Empty productions are not supported: ${rule.id}`);
      }
      ruleIds.add(rule.id);
    }

    // Zero-width and cyclic unit rules need special algorithms. Reject them
    // rather than let a finite-span chart contain unbounded derivation chains.
    this.assertAcyclicUnitProductions(rules);
    this.rules = rules;
  }

  /** Parse all spans, then require the requested start symbol to cover input. */
  parse(tokens: ChartToken[], rootType: string): ParseForest {
    const chart = new Map<string, ForestNode>();
    const alternativeKeys = new Map<string, Set<string>>();
    const nodeFor = (type: string, start: number, end: number): ForestNode => {
      const key = spanKey(type, start, end);
      let node = chart.get(key);
      if (!node) {
        node = {
          id: key,
          type,
          start,
          end,
          alternatives: [],
        };
        chart.set(key, node);
        alternativeKeys.set(key, new Set<string>());
      }
      return node;
    };

    for (let spanLength = 1; spanLength <= tokens.length; spanLength += 1) {
      for (let start = 0; start + spanLength <= tokens.length; start += 1) {
        const end = start + spanLength;
        let changed: boolean;

        // Revisit this span while rules add new alternatives. This fixed point
        // supports left-recursive grammars without discarding earlier parses.
        do {
          changed = false;
          for (const rule of this.rules) {
            // Match one production from left to right. Terminals consume one
            // token; nonterminals may consume any already-built subspan.
            const match = (
              rhsIndex: number,
              position: number,
              children: ForestChild[]
            ): void => {
              if (rhsIndex === rule.rhs.length) {
                if (position !== end) return;

                const parent = nodeFor(rule.lhs, start, end);
                // Identical rule/children combinations are duplicate work;
                // different child nodes remain separate ambiguous readings.
                const alternativeKey = `${rule.id}\u0000${children
                  .map((child) =>
                    isForestNode(child)
                      ? child.id
                      : `token:${child.type}:${child.sourceStart}:${child.sourceEnd}`
                  )
                  .join("\u0000")}`;
                const keys = alternativeKeys.get(parent.id);
                if (!keys?.has(alternativeKey)) {
                  keys?.add(alternativeKey);
                  parent.alternatives.push({
                    ruleId: rule.id,
                    children: children.slice(),
                    operator: rule.operator,
                  });
                  changed = true;
                }
                return;
              }

              const expected = rule.rhs[rhsIndex];
              if (expected.kind === "terminal") {
                const token = tokens[position];
                if (position < end && token.type === expected.type) {
                  match(rhsIndex + 1, position + 1, [...children, token]);
                }
                return;
              }

              for (let childEnd = position + 1; childEnd <= end; childEnd += 1) {
                const child = chart.get(
                  spanKey(expected.type, position, childEnd)
                );
                if (child) {
                  match(rhsIndex + 1, childEnd, [...children, child]);
                }
              }
            };

            match(0, start, []);
          }
        } while (changed);
      }
    }

    const root = chart.get(spanKey(rootType, 0, tokens.length));
    if (!root || root.alternatives.length === 0) {
      throw new SyntaxError(`No ${rootType} parse spans the full input.`);
    }

    return {
      tokens: tokens.slice(),
      // Exclude incomplete nodes created while trying possible productions.
      nodes: Array.from(chart.values()).filter(
        (node) => node.alternatives.length > 0
      ),
      root,
    };
  }

  private assertAcyclicUnitProductions(rules: ProductionRule[]): void {
    // A unit rule has no terminals and does not shorten the covered span.
    // Cycles among such rules would make a forest node recursively contain
    // itself, which bounded tree enumeration cannot turn into finite trees.
    const edges = new Map<string, string[]>();
    for (const rule of rules) {
      if (rule.rhs.length === 1 && rule.rhs[0].kind === "nonterminal") {
        const targets = edges.get(rule.lhs) ?? [];
        targets.push(rule.rhs[0].type);
        edges.set(rule.lhs, targets);
      }
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (type: string): void => {
      if (visiting.has(type)) {
        throw new Error(`Cyclic unit productions are not supported (${type}).`);
      }
      if (visited.has(type)) return;
      visiting.add(type);
      for (const target of edges.get(type) ?? []) visit(target);
      visiting.delete(type);
      visited.add(type);
    };

    for (const type of edges.keys()) visit(type);
  }
}

/**
 * Expands the packed forest into at most `limit` concrete trees. The forest
 * can represent exponentially many readings, so callers must choose a bound.
 */
export function enumerateParses(
  root: ForestNode,
  limit = 128
): ParseEnumeration {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("Parse enumeration limit must be a positive integer.");
  }

  const expand = (
    node: ForestNode,
    ancestors: Set<string>
  ): ParseTree[] => {
    if (ancestors.has(node.id)) {
      throw new Error(`Cyclic parse forest encountered at ${node.type}.`);
    }

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(node.id);
    const trees: ParseTree[] = [];

    for (const alternative of node.alternatives) {
      // Each child contributes a set of choices; combining them forms the
      // Cartesian product of derivations for this production.
      let combinations: ParseTreeChild[][] = [[]];

      for (const child of alternative.children) {
        const childOptions = isForestNode(child)
          ? expand(child, nextAncestors)
          : [child];
        const nextCombinations: ParseTreeChild[][] = [];
        for (const combination of combinations) {
          for (const childOption of childOptions) {
            nextCombinations.push([...combination, childOption]);
            if (nextCombinations.length > limit) break;
          }
          if (nextCombinations.length > limit) break;
        }
        combinations = nextCombinations;
      }

      for (const children of combinations) {
        trees.push({
          type: node.type,
          ruleId: alternative.ruleId,
          start: node.start,
          end: node.end,
          children,
          operator: alternative.operator,
        });
        if (trees.length > limit) return trees;
      }
    }

    return trees;
  };

  const allParses = expand(root, new Set<string>());
  return {
    parses: allParses.slice(0, limit),
    truncated: allParses.length > limit,
  };
}

export class LinearFeatureScorer {
  private readonly weights: Record<string, number>;
  private readonly weightHistory: Array<Record<string, number>> = [];

  constructor(initialWeights: Record<string, number> = {}) {
    this.assertFiniteFeatures(initialWeights);
    this.weights = { ...initialWeights };
  }

  /**
   * Count rule usage and precedence/associativity inversions in one tree.
   * Counts let a single learned weight apply consistently to repeated evidence.
   */
  features(tree: ParseTree): Record<string, number> {
    const features: Record<string, number> = {};
    const add = (name: string): void => {
      features[name] = (features[name] ?? 0) + 1;
    };

    const visit = (node: ParseTree): void => {
      add(`rule:${node.ruleId}`);
      if (node.operator) {
        // Only operator-bearing child roots can violate parent precedence or
        // associativity; ordinary grammar nesting is not an operator conflict.
        for (const [side, child] of [
          ["left", node.children[0]],
          ["right", node.children[node.children.length - 1]],
        ] as Array<[string, ParseTreeChild | undefined]>) {
          if (!child || !isParseTree(child) || !child.operator) continue;
          if (child.operator.precedence < node.operator.precedence) {
            add("precedence-inversion");
          }
          if (
            child.operator.precedence === node.operator.precedence &&
            ((node.operator.associativity === "left" && side === "right") ||
              (node.operator.associativity === "right" && side === "left"))
          ) {
            add("associativity-inversion");
          }
        }
      }

      for (const child of node.children) {
        if (isParseTree(child)) visit(child);
      }
    };

    visit(tree);
    return features;
  }

  score(features: Record<string, number>): number {
    this.assertFiniteFeatures(features);
    return Object.entries(features).reduce(
      (total, [feature, value]) => total + (this.weights[feature] ?? 0) * value,
      0
    );
  }

  learnPreference(
    preferred: Record<string, number>,
    rejected: Record<string, number>,
    learningRate = 1
  ): PreferenceUpdate {
    if (!Number.isFinite(learningRate) || learningRate <= 0) {
      throw new Error("Learning rate must be a positive finite number.");
    }
    this.assertFiniteFeatures(preferred);
    this.assertFiniteFeatures(rejected);

    const differences = new Map<string, number>();
    const featureNames = new Set([
      ...Object.keys(preferred),
      ...Object.keys(rejected),
    ]);
    let squaredMagnitude = 0;
    for (const feature of featureNames) {
      const difference = (preferred[feature] ?? 0) - (rejected[feature] ?? 0);
      differences.set(feature, difference);
      squaredMagnitude += difference * difference;
    }
    if (squaredMagnitude === 0) {
      throw new Error("These parses have no distinguishing features to learn.");
    }

    const preferredScoreBefore = this.score(preferred);
    const rejectedScoreBefore = this.score(rejected);
    const scoreDifference = rejectedScoreBefore - preferredScoreBefore;
    // A linear update along the feature-difference vector raises the chosen
    // parse above the rejected one by at least learningRate. Scale the step
    // when needed so the requested margin is reached in this single update.
    const step = Math.max(
      learningRate,
      (scoreDifference + learningRate) / squaredMagnitude
    );
    const weightDeltas: Record<string, number> = {};
    this.weightHistory.push({ ...this.weights });
    for (const [feature, difference] of differences) {
      const delta = step * difference;
      this.weights[feature] = (this.weights[feature] ?? 0) + delta;
      weightDeltas[feature] = delta;
    }

    return {
      preferredFeatures: { ...preferred },
      rejectedFeatures: { ...rejected },
      weightDeltas,
      preferredScoreBefore,
      rejectedScoreBefore,
      preferredScoreAfter: this.score(preferred),
      rejectedScoreAfter: this.score(rejected),
    };
  }

  undoLastUpdate(): boolean {
    const previousWeights = this.weightHistory.pop();
    if (!previousWeights) return false;

    // Restore the full snapshot so undo exactly reverses one preference event.
    for (const feature of Object.keys(this.weights)) delete this.weights[feature];
    Object.assign(this.weights, previousWeights);
    return true;
  }

  getWeights(): Record<string, number> {
    return { ...this.weights };
  }

  private assertFiniteFeatures(features: Record<string, number>): void {
    for (const [feature, value] of Object.entries(features)) {
      if (!Number.isFinite(value)) {
        throw new Error(`Feature values must be finite (${feature}).`);
      }
    }
  }
}
