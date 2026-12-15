require("ts-node").register({ project: "tsconfig.chart.json" });

const assert = require("assert");
const {
  ChartParser,
  LinearFeatureScorer,
  enumerateParses,
} = require("../src/experimental/chart-parser");

const terminal = (type) => ({ kind: "terminal", type });
const nonterminal = (type) => ({ kind: "nonterminal", type });

const arithmeticRules = [
  { id: "number", lhs: "E", rhs: [terminal("NUMBER")] },
  {
    id: "add",
    lhs: "E",
    rhs: [nonterminal("E"), terminal("+"), nonterminal("E")],
    operator: { symbol: "+", precedence: 10, associativity: "left" },
  },
];

const arithmeticTokens = [
  { type: "NUMBER", text: "1", sourceStart: 0, sourceEnd: 1 },
  { type: "+", text: "+", sourceStart: 2, sourceEnd: 3 },
  { type: "NUMBER", text: "2", sourceStart: 4, sourceEnd: 5 },
  { type: "+", text: "+", sourceStart: 6, sourceEnd: 7 },
  { type: "NUMBER", text: "3", sourceStart: 8, sourceEnd: 9 },
];

const precedenceRules = [
  { id: "number", lhs: "E", rhs: [terminal("NUMBER")] },
  {
    id: "add",
    lhs: "E",
    rhs: [nonterminal("E"), terminal("+"), nonterminal("E")],
    operator: { symbol: "+", precedence: 10, associativity: "left" },
  },
  {
    id: "multiply",
    lhs: "E",
    rhs: [nonterminal("E"), terminal("*"), nonterminal("E")],
    operator: { symbol: "*", precedence: 20, associativity: "left" },
  },
];

describe("Chart parser experiment", () => {
  it("retains both derivations for an ambiguous expression", () => {
    const forest = new ChartParser(arithmeticRules).parse(
      arithmeticTokens,
      "E"
    );
    const parses = enumerateParses(forest.root);

    assert.strictEqual(forest.root.alternatives.length, 2);
    assert.strictEqual(parses.parses.length, 2);
    assert.strictEqual(parses.truncated, false);
  });

  it("rejects input that has no full-span derivation", () => {
    const parser = new ChartParser(arithmeticRules);
    assert.throws(
      () => parser.parse(arithmeticTokens.slice(0, 4), "E"),
      /spans the full input/
    );
  });

  it("bounds parse enumeration and reports omitted derivations", () => {
    const forest = new ChartParser(arithmeticRules).parse(
      arithmeticTokens,
      "E"
    );
    const result = enumerateParses(forest.root, 1);

    assert.strictEqual(result.parses.length, 1);
    assert.strictEqual(result.truncated, true);
  });

  it("rejects empty productions and cyclic unit productions", () => {
    assert.throws(
      () => new ChartParser([{ id: "empty", lhs: "E", rhs: [] }]),
      /Empty productions/
    );
    assert.throws(
      () => new ChartParser([
        { id: "a-to-b", lhs: "A", rhs: [nonterminal("B")] },
        { id: "b-to-a", lhs: "B", rhs: [nonterminal("A")] },
      ]),
      /Cyclic unit productions/
    );
  });

  it("ranks a higher-precedence child above an inverted grouping", () => {
    const tokens = [
      { type: "NUMBER", text: "1", sourceStart: 0, sourceEnd: 1 },
      { type: "+", text: "+", sourceStart: 2, sourceEnd: 3 },
      { type: "NUMBER", text: "2", sourceStart: 4, sourceEnd: 5 },
      { type: "*", text: "*", sourceStart: 6, sourceEnd: 7 },
      { type: "NUMBER", text: "3", sourceStart: 8, sourceEnd: 9 },
    ];
    const forest = new ChartParser(precedenceRules).parse(tokens, "E");
    const parses = enumerateParses(forest.root).parses;
    const additionRoot = parses.find((tree) => tree.ruleId === "add");
    const multiplicationRoot = parses.find((tree) => tree.ruleId === "multiply");
    const scorer = new LinearFeatureScorer({
      "precedence-inversion": -100,
    });

    assert(
      scorer.score(scorer.features(additionRoot)) >
        scorer.score(scorer.features(multiplicationRoot))
    );
  });

  it("learns an explicit preference between distinguishable parses", () => {
    const forest = new ChartParser(arithmeticRules).parse(
      arithmeticTokens,
      "E"
    );
    const parses = enumerateParses(forest.root).parses;
    const leftAssociative = parses.find((tree) => tree.children[0].end === 3);
    const rightAssociative = parses.find((tree) => tree.children[0].end === 1);
    const scorer = new LinearFeatureScorer({
      "associativity-inversion": -10,
    });
    const before = scorer.getWeights();

    const update = scorer.learnPreference(
      scorer.features(rightAssociative),
      scorer.features(leftAssociative)
    );

    assert(
      update.preferredScoreAfter > update.rejectedScoreAfter
    );
    assert.notStrictEqual(
      scorer.getWeights()["associativity-inversion"],
      before["associativity-inversion"]
    );
    assert(
      scorer.score(scorer.features(rightAssociative)) >
        scorer.score(scorer.features(leftAssociative))
    );
    assert.strictEqual(scorer.undoLastUpdate(), true);
    assert.deepStrictEqual(scorer.getWeights(), before);
    assert.strictEqual(scorer.undoLastUpdate(), false);
  });
});
