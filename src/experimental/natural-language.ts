/**
 * Controlled-English parsing experiment. Syntax is produced once by the
 * shared chart parser; the three small semantic scorers then rank the same
 * candidate trees. Their scores are demonstrations, not trained probabilities.
 */

import {
  ChartParser,
  enumerateParses,
} from "./chart-parser";
import type {
  ChartToken,
  GrammarSymbol,
  ParseForest,
  ParseTree,
  ParseTreeChild,
  ProductionRule,
} from "./chart-parser";

export type LanguageEngine = "sLTN" | "XGBoost" | "FGA";
export type SemanticClass = "person" | "instrument" | "artifact" | "celestial";

export interface LanguageCandidate {
  key: string;
  tree: ParseTree;
  attachment: "NP" | "VP" | null;
  score: number;
  reading: string;
  interpretation: string;
  evidence: string[];
}

export interface LanguageExperimentResult {
  forest: ParseForest;
  candidates: LanguageCandidate[];
  truncated: boolean;
}

export interface LanguageEngineDescription {
  name: string;
  detail: string;
  caveat: string;
}

const terminal = (type: string): GrammarSymbol => ({ kind: "terminal", type });
const nonterminal = (type: string): GrammarSymbol => ({
  kind: "nonterminal",
  type,
});

// This grammar deliberately leaves one PP structurally ambiguous: the PP can
// extend the object NP or the VP. Semantic scoring happens after both survive.
export const naturalLanguageRules: ProductionRule[] = [
  { id: "sentence", lhs: "S", rhs: [nonterminal("NP"), nonterminal("VP")] },
  { id: "proper-name", lhs: "NP", rhs: [terminal("PROPER")] },
  {
    id: "determiner-noun",
    lhs: "NP",
    rhs: [terminal("DET"), terminal("NOUN")],
  },
  {
    id: "noun-pp-attachment",
    lhs: "NP",
    rhs: [nonterminal("NP"), nonterminal("PP")],
  },
  {
    id: "verb-object",
    lhs: "VP",
    rhs: [terminal("VERB"), nonterminal("NP")],
  },
  {
    id: "vp-pp-attachment",
    lhs: "VP",
    rhs: [nonterminal("VP"), nonterminal("PP")],
  },
  {
    id: "prepositional-phrase",
    lhs: "PP",
    rhs: [terminal("PREP"), nonterminal("NP")],
  },
];

// The lexicon is intentionally tiny and hand-typed. Semantic classes are
// evidence for the prototypes, not a general ontology of English words.
const words: Record<string, { type: string; semanticClass?: SemanticClass }> = {
  a: { type: "DET" },
  an: { type: "DET" },
  the: { type: "DET" },
  i: { type: "PROPER", semanticClass: "person" },
  john: { type: "PROPER", semanticClass: "person" },
  maya: { type: "PROPER", semanticClass: "person" },
  astronomer: { type: "NOUN", semanticClass: "person" },
  man: { type: "NOUN", semanticClass: "person" },
  telescope: { type: "NOUN", semanticClass: "instrument" },
  binoculars: { type: "NOUN", semanticClass: "instrument" },
  star: { type: "NOUN", semanticClass: "celestial" },
  book: { type: "NOUN", semanticClass: "artifact" },
  door: { type: "NOUN", semanticClass: "artifact" },
  trail: { type: "NOUN", semanticClass: "artifact" },
  observatory: { type: "NOUN", semanticClass: "artifact" },
  hat: { type: "NOUN", semanticClass: "artifact" },
  badge: { type: "NOUN", semanticClass: "artifact" },
  saw: { type: "VERB" },
  see: { type: "VERB" },
  observed: { type: "VERB" },
  opened: { type: "VERB" },
  began: { type: "VERB" },
  with: { type: "PREP" },
  in: { type: "PREP" },
};

const engineDescriptions: Record<LanguageEngine, LanguageEngineDescription> = {
  sLTN: {
    name: "Structural Logic Tensor Network",
    detail:
      "Scores candidate readings by fuzzy satisfaction of explicit lexical and attachment constraints.",
    caveat:
      "Proof of concept: hand-set fuzzy predicates, not a trained tensor network or general English model.",
  },
  XGBoost: {
    name: "XGBoost-style boosted trees",
    detail:
      "Ranks readings with a small, inspectable ensemble of decision stumps over attachment and lexical features.",
    caveat:
      "Proof of concept: fixed demonstration trees, not a model trained with XGBoost or a corpus.",
  },
  FGA: {
    name: "Functional Geometric Algebra",
    detail:
      "Builds typed event-role bindings with grade-2 role–filler blades, then checks whether the reading fits the tiny lexicon.",
    caveat:
      "Proof of concept: a small basis and hand-authored lexical types; the full FGA proposal and learned rotors are not implemented.",
  },
};

interface ScannedWord {
  text: string;
  definition: { type: string; semanticClass?: SemanticClass };
  start: number;
  end: number;
}

interface SemanticReading {
  subject: ScannedWord;
  verb: ScannedWord;
  object: ScannedWord;
  pp?: {
    preposition: ScannedWord;
    noun: ScannedWord;
    attachment: "NP" | "VP";
  };
}

interface ScoredReading {
  score: number;
  evidence: string[];
  interpretation?: string;
}

const isParseTree = (child: ParseTreeChild): child is ParseTree =>
  "ruleId" in child;

export function scanNaturalLanguageTokens(source: string): ChartToken[] {
  const result: ChartToken[] = [];
  const expression = /\s+|[A-Za-z]+|[.?!,]/gy;
  let cursor = 0;
  let ended = false;
  while (cursor < source.length) {
    expression.lastIndex = cursor;
    const match = expression.exec(source);
    if (!match) {
      throw new SyntaxError(`Unsupported character at position ${cursor}.`);
    }
    cursor = expression.lastIndex;
    const text = match[0];
    if (/^\s+$/.test(text)) continue;
    if (/^[.?!,]$/.test(text)) {
      // The demo accepts only one optional final period; punctuation is not
      // part of the grammar and therefore does not become a chart token.
      if (text !== "." || ended || source.slice(cursor).trim() !== "") {
        throw new SyntaxError("Use words and at most one final period.");
      }
      ended = true;
      continue;
    }
    if (ended) {
      throw new SyntaxError("No words may follow the final period.");
    }
    const definition = words[text.toLowerCase()];
    if (!definition) {
      throw new SyntaxError(`The controlled-English lexicon does not include "${text}".`);
    }
    result.push({
      type: definition.type,
      text,
      sourceStart: match.index,
      sourceEnd: cursor,
    });
  }
  if (result.length === 0) {
    throw new SyntaxError("Enter a sentence using the controlled-English lexicon.");
  }
  return result;
}

function getChild(
  tree: ParseTree,
  type: string,
): ParseTree | undefined {
  return tree.children.find(
    (child): child is ParseTree => isParseTree(child) && child.type === type,
  );
}

function getToken(
  tree: ParseTree,
  type: string,
): ChartToken | undefined {
  return tree.children.find(
    (child): child is ChartToken => !isParseTree(child) && child.type === type,
  );
}

function findToken(tree: ParseTree, type: string): ChartToken | undefined {
  const direct = getToken(tree, type);
  if (direct) return direct;
  for (const child of tree.children) {
    if (isParseTree(child)) {
      const nested = findToken(child, type);
      if (nested) return nested;
    }
  }
  return undefined;
}

function asWord(token: ChartToken): ScannedWord {
  const definition = words[token.text.toLowerCase()];
  if (!definition) {
    throw new Error(`Missing lexicon entry for "${token.text}".`);
  }
  return { text: token.text, definition, start: token.sourceStart, end: token.sourceEnd };
}

function getSemanticReading(tree: ParseTree): SemanticReading {
  // The grammar can compose more phrases than this semantic adapter handles.
  // Reject unsupported structures instead of silently assigning them roles.
  const countPrepositionalPhrases = (node: ParseTree): number =>
    (node.ruleId === "prepositional-phrase" ? 1 : 0) +
    node.children.reduce(
      (count, child) => count + (isParseTree(child) ? countPrepositionalPhrases(child) : 0),
      0,
    );
  if (countPrepositionalPhrases(tree) > 1) {
    throw new SyntaxError("This prototype currently interprets at most one prepositional phrase per sentence.");
  }
  const subjectTree = getChild(tree, "NP");
  let vp = getChild(tree, "VP");
  if (!subjectTree || !vp) {
    throw new Error("Malformed sentence parse.");
  }

  let ppTree: ParseTree | undefined;
  let attachment: "NP" | "VP" | undefined;
  if (vp.ruleId === "vp-pp-attachment") {
    ppTree = getChild(vp, "PP");
    vp = getChild(vp, "VP");
    attachment = "VP";
  }
  if (!vp || vp.ruleId !== "verb-object") {
    throw new Error("Expected a transitive verb phrase in the sentence.");
  }

  const objectTree = getChild(vp, "NP");
  const subjectToken = findToken(subjectTree, "PROPER") ??
    findToken(subjectTree, "NOUN");
  const verbToken = getToken(vp, "VERB");
  if (!objectTree || !subjectToken || !verbToken) {
    throw new Error("Could not identify the sentence's subject, verb, and object.");
  }

  if (!ppTree && objectTree.ruleId === "noun-pp-attachment") {
    ppTree = getChild(objectTree, "PP");
    attachment = "NP";
  }
  const objectToken = findToken(objectTree, "NOUN");
  if (!objectToken) {
    throw new Error("Could not identify the object noun.");
  }

  let pp: SemanticReading["pp"];
  if (ppTree) {
    const prepositionToken = getToken(ppTree, "PREP");
    const ppObjectTree = getChild(ppTree, "NP");
    const ppNounToken = ppObjectTree
      ? findToken(ppObjectTree, "NOUN")
      : undefined;
    if (!prepositionToken || !ppNounToken || !attachment) {
      throw new Error("Could not interpret the attached prepositional phrase.");
    }
    pp = {
      preposition: asWord(prepositionToken),
      noun: asWord(ppNounToken),
      attachment,
    };
  }

  return {
    subject: asWord(subjectToken),
    verb: asWord(verbToken),
    object: asWord(objectToken),
    pp,
  };
}

function readingText(tree: ParseTree): string {
  const children = tree.children.map((child) =>
    isParseTree(child) ? readingText(child) : child.text
  );
  return `${tree.type}(${children.join(" ")})`;
}

function parseKey(tree: ParseTree): string {
  return `${tree.ruleId}@${tree.start}:${tree.end}[${tree.children
    .map((child) => isParseTree(child) ? parseKey(child) : child.type + child.sourceStart)
    .join(",")}]`;
}

function baseInterpretation(reading: SemanticReading): string {
  const subject = reading.subject.text;
  const verb = reading.verb.text.toLowerCase();
  const object = reading.object.text.toLowerCase();
  if (verb === "began" && object === "book") {
    return `begin(read(${reading.object.text})) — a telic, purpose-based coercion for “book.”`;
  }
  if (!reading.pp) {
    return `${verb}(${subject}, ${object})`;
  }
  if (reading.pp.attachment === "VP" && reading.pp.preposition.text.toLowerCase() === "with") {
    return `${verb}(${subject}, ${object}, instrument=${reading.pp.noun.text.toLowerCase()})`;
  }
  if (reading.pp.attachment === "NP") {
    return `${verb}(${subject}, ${object} ${reading.pp.preposition.text.toLowerCase()} ${reading.pp.noun.text.toLowerCase()})`;
  }
  return `${verb}(${subject}, ${object}) with ${reading.pp.noun.text.toLowerCase()}`;
}

function lukasiewiczImplication(antecedent: number, consequent: number): number {
  // Łukasiewicz implication: values in [0, 1], with 1 meaning fully satisfied.
  return Math.min(1, 1 - antecedent + consequent);
}

function scoreWithSLTN(reading: SemanticReading): {
  score: number;
  evidence: string[];
} {
  if (!reading.pp || reading.pp.preposition.text.toLowerCase() !== "with") {
    return {
      score: 1,
      evidence: ["No competing PP attachment; the explicit constraints are satisfied."],
    };
  }

  const ppIsInstrument = reading.pp.noun.definition.semanticClass === "instrument"
    ? 1
    : 0.15;
  const verbSupportsInstrument = ["saw", "see", "observed"].includes(
    reading.verb.text.toLowerCase(),
  ) ? 0.95 : 0.35;
  const npAttachment = reading.pp.attachment === "NP" ? 1 : 0;
  const vpAttachment = reading.pp.attachment === "VP" ? 1 : 0;
  const possessorCanOwn = reading.object.definition.semanticClass === "person"
    ? 0.9
    : 0.1;
  // Multiplication is the product t-norm for the rule antecedent. The
  // resulting mean is a hand-set rule-satisfaction score, not a probability.
  const instrumentConstraint = lukasiewiczImplication(
    vpAttachment * ppIsInstrument,
    verbSupportsInstrument,
  );
  const possessorConstraint = lukasiewiczImplication(
    npAttachment,
    possessorCanOwn,
  );
  return {
    score: (instrumentConstraint + possessorConstraint) / 2,
    evidence: [
      `VP-attachment → instrument fits verb: ${instrumentConstraint.toFixed(2)}`,
      `NP-attachment → head can possess modifier: ${possessorConstraint.toFixed(2)}`,
      "Score is mean Lukasiewicz implication satisfaction; predicates are hand-set.",
    ],
  };
}

function scoreWithBoostedTrees(reading: SemanticReading): {
  score: number;
  evidence: string[];
} {
  if (!reading.pp || reading.pp.preposition.text.toLowerCase() !== "with") {
    return {
      score: 0,
      evidence: ["The demonstration trees have no attachment decision for this reading."],
    };
  }

  const isVerbAttachment = reading.pp.attachment === "VP";
  const isInstrument = reading.pp.noun.definition.semanticClass === "instrument";
  const isPersonHead = reading.object.definition.semanticClass === "person";
  const seesVerb = ["saw", "see", "observed"].includes(
    reading.verb.text.toLowerCase(),
  );
  // Each fixed leaf mimics a tiny tree's contribution. No trees are trained
  // here; the real XGBoost baseline lives in the separate local training path.
  const leaves = [
    isInstrument ? 0.25 : 0,
    seesVerb ? (isVerbAttachment ? 0.4 : -0.1) : 0,
    isPersonHead ? (isVerbAttachment ? -0.25 : 0.65) : 0,
    !isPersonHead && isVerbAttachment ? 0.15 : 0,
  ];
  return {
    score: leaves.reduce((sum, leaf) => sum + leaf, 0),
    evidence: leaves.map((leaf, index) =>
      `Tree ${index + 1} leaf: ${leaf >= 0 ? "+" : ""}${leaf.toFixed(2)}`
    ),
  };
}

const roleIndices: Record<string, number> = {
  agent: 0,
  theme: 1,
  instrument: 2,
  possessor: 3,
  associated: 4,
};

// FGA assigns a basis vector to each semantic role and entity. Keeping these
// small maps explicit makes each role/filler binding inspectable in the demo.
const entityIndices: Record<string, number> = {
  john: 5,
  maya: 6,
  i: 7,
  astronomer: 8,
  man: 9,
  telescope: 10,
  binoculars: 11,
  star: 12,
  book: 13,
  door: 14,
  trail: 15,
  observatory: 16,
  hat: 17,
  badge: 18,
};

interface BladeTerm {
  mask: number;
  coefficient: number;
}

function wedgeBasis(left: number, right: number): BladeTerm | undefined {
  if (left === right) return undefined;
  // The wedge product is antisymmetric: swapping basis-vector order flips sign.
  // The bit mask records which two basis vectors participate in the blade.
  return {
    mask: (1 << left) | (1 << right),
    coefficient: left < right ? 1 : -1,
  };
}

function encodeFgaBindings(reading: SemanticReading): {
  bindings: string[];
  grade: number;
} {
  const bindings: Array<{ role: string; filler: string }> = [
    { role: "agent", filler: reading.subject.text },
    { role: "theme", filler: reading.object.text },
  ];
  if (reading.pp?.attachment === "VP") {
    bindings.push({ role: "instrument", filler: reading.pp.noun.text });
  } else if (reading.pp?.attachment === "NP") {
    // This prototype interprets an NP-attached PP as an association with the
    // object, represented by separate possessor and associated-noun bindings.
    bindings.push(
      { role: "possessor", filler: reading.object.text },
      { role: "associated", filler: reading.pp.noun.text },
    );
  }

  return {
    grade: 2,
    bindings: bindings.map(({ role, filler }) => {
      const roleIndex = roleIndices[role];
      const fillerIndex = entityIndices[filler.toLowerCase()];
      if (roleIndex === undefined || fillerIndex === undefined) {
        throw new Error(`No FGA basis vector is defined for ${role}=${filler}.`);
      }
      const blade = wedgeBasis(roleIndex, fillerIndex);
      if (!blade) {
        throw new Error(`Role and filler share a basis vector: ${role}=${filler}.`);
      }
      return `${role}∧${filler.toLowerCase()} = ${blade.coefficient > 0 ? "+" : "−"}e${roleIndex + 1}∧e${fillerIndex + 1} [mask 0x${blade.mask.toString(16)}]`;
    }),
  };
}

function scoreWithFga(reading: SemanticReading): {
  score: number;
  interpretation: string;
  evidence: string[];
} {
  const encoded = encodeFgaBindings(reading);
  const violations: string[] = [];
  if (reading.pp?.attachment === "VP" &&
      reading.pp.noun.definition.semanticClass !== "instrument") {
    violations.push("the VP instrument slot expects a tool-like filler");
  }
  if (reading.pp?.attachment === "NP" &&
      reading.object.definition.semanticClass !== "person") {
    violations.push("the NP possessor slot expects an animate head");
  }
  const score = Math.max(0, 1 - violations.length * 0.7);
  const interpretation = baseInterpretation(reading);
  return {
    score,
    interpretation,
    evidence: [
      `${encoded.grade === 2 ? "Grade-2" : `Grade-${encoded.grade}`} role–filler bindings: ${encoded.bindings.join(" + ")}`,
      violations.length
        ? `Type mismatch: ${violations.join("; ")}.`
        : "All role fillers match the hand-authored semantic types.",
      reading.pp && score === 1
        ? "Both PP attachments are well typed; FGA alone does not resolve this ambiguity."
        : "The type check is a structural constraint, not a learned preference.",
    ],
  };
}

export function describeLanguageEngine(
  engine: LanguageEngine,
): LanguageEngineDescription {
  return engineDescriptions[engine];
}

export function parseNaturalLanguage(
  source: string,
  engine: LanguageEngine,
): LanguageExperimentResult {
  const tokens = scanNaturalLanguageTokens(source);
  const forest = new ChartParser(naturalLanguageRules).parse(tokens, "S");
  // Enumerate only a bounded number of trees; the packed forest itself keeps
  // the chart compact even when a grammar yields many derivations.
  const enumeration = enumerateParses(forest.root, 64);
  const candidates = enumeration.parses.map((tree): LanguageCandidate => {
    const semanticReading = getSemanticReading(tree);
    const scored: ScoredReading = engine === "sLTN"
      ? scoreWithSLTN(semanticReading)
      : engine === "XGBoost"
        ? scoreWithBoostedTrees(semanticReading)
        : scoreWithFga(semanticReading);
    return {
      key: parseKey(tree),
      tree,
      attachment: semanticReading.pp?.attachment ?? null,
      score: scored.score,
      reading: readingText(tree),
      interpretation: scored.interpretation ?? baseInterpretation(semanticReading),
      evidence: scored.evidence,
    };
  }).sort((left, right) =>
    right.score - left.score || left.key.localeCompare(right.key)
  );

  // Every engine sees the same candidate set. Sorting affects presentation,
  // not which structures the chart parser considered.
  return {
    forest,
    candidates,
    truncated: enumeration.truncated,
  };
}
