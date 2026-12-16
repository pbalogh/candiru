require("ts-node").register({ project: "tsconfig.chart.json" });

const assert = require("assert");
const {
  describeLanguageEngine,
  parseNaturalLanguage,
  scanNaturalLanguageTokens,
} = require("../src/experimental/natural-language");

function containsRule(tree, ruleId) {
  if (tree.ruleId === ruleId) return true;
  return tree.children.some(
    (child) => "ruleId" in child && containsRule(child, ruleId)
  );
}

describe("Controlled-English engine experiments", () => {
  const ambiguousSentence = "John saw the man with the telescope.";

  it("exposes lexical token types and source ranges for inspection", () => {
    const tokens = scanNaturalLanguageTokens("John saw the man.");

    assert.deepStrictEqual(
      tokens.map(({ type, text, sourceStart, sourceEnd }) => ({
        type,
        text,
        sourceStart,
        sourceEnd,
      })),
      [
        { type: "PROPER", text: "John", sourceStart: 0, sourceEnd: 4 },
        { type: "VERB", text: "saw", sourceStart: 5, sourceEnd: 8 },
        { type: "DET", text: "the", sourceStart: 9, sourceEnd: 12 },
        { type: "NOUN", text: "man", sourceStart: 13, sourceEnd: 16 },
      ]
    );
  });

  it("keeps noun-phrase and verb-phrase attachments in one packed chart", () => {
    const result = parseNaturalLanguage(ambiguousSentence, "FGA");

    assert.strictEqual(result.candidates.length, 2);
    assert(
      result.candidates.some((candidate) =>
        containsRule(candidate.tree, "noun-pp-attachment")
      )
    );
    assert(
      result.candidates.some((candidate) =>
        containsRule(candidate.tree, "vp-pp-attachment")
      )
    );
    assert.strictEqual(result.truncated, false);
  });

  it("lets proof-of-concept scorers reach different readings with inspectable evidence", () => {
    const softLogic = parseNaturalLanguage(ambiguousSentence, "sLTN");
    const boostedTrees = parseNaturalLanguage(ambiguousSentence, "XGBoost");
    const fga = parseNaturalLanguage(ambiguousSentence, "FGA");

    assert(softLogic.candidates[0].interpretation.includes("instrument=telescope"));
    assert(boostedTrees.candidates[0].interpretation.includes("man with telescope"));
    assert(softLogic.candidates[0].evidence.some((item) => item.includes("Lukasiewicz")));
    assert(boostedTrees.candidates[0].evidence.some((item) => item.startsWith("Tree")));
    assert(fga.candidates.every((candidate) => candidate.score === 1));
    assert(fga.candidates.every((candidate) =>
      candidate.evidence.some((item) => item.includes("does not resolve"))
    ));
    assert.match(describeLanguageEngine("XGBoost").caveat, /not a model trained with XGBoost/);
  });

  it("uses lexical type pressure to reject implausible FGA attachments", () => {
    const result = parseNaturalLanguage(
      "The astronomer observed the star with the telescope.",
      "FGA",
    );
    const instrumentReading = result.candidates.find((candidate) =>
      candidate.interpretation.includes("instrument=telescope")
    );
    const possessorReading = result.candidates.find((candidate) =>
      candidate.interpretation.includes("star with telescope")
    );

    assert.strictEqual(instrumentReading.score, 1);
    assert(Math.abs(possessorReading.score - 0.3) < 1e-12);
    assert(possessorReading.evidence.some((item) => item.includes("animate head")));
  });

  it("shows a qualia-based coercion in the controlled lexicon", () => {
    const result = parseNaturalLanguage("Maya began the book.", "FGA");

    assert.strictEqual(result.candidates.length, 1);
    assert.match(result.candidates[0].interpretation, /begin\(read\(book\)\)/);
    assert.match(describeLanguageEngine("FGA").caveat, /hand-authored lexical types/);
  });

  it("reports unsupported words and unhandled multiple-PP sentences", () => {
    assert.throws(
      () => parseNaturalLanguage("John admired the telescope.", "sLTN"),
      /lexicon does not include "admired"/,
    );
    assert.throws(
      () => parseNaturalLanguage(
        "John saw the man with the telescope in the observatory.",
        "FGA",
      ),
      /at most one prepositional phrase/,
    );
  });
});
