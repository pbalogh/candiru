const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  evaluateDataset,
  validateDataset,
} = require("../scripts/evaluateNaturalLanguageDataset");
const { generateDataset } = require("../scripts/generateSyntheticLanguageDataset");

const dataset = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, "../data/natural-language/showcase.v1.json"),
  "utf8",
));
const cloneDataset = () => JSON.parse(JSON.stringify(dataset));

describe("Natural-language dataset and evaluation harness", () => {
  it("accepts the versioned showcase dataset", () => {
    assert.strictEqual(validateDataset(dataset), true);
  });

  it("rejects preferred annotations that are not among acceptable readings", () => {
    const invalid = cloneDataset();
    invalid.examples[1].preferredAttachments = ["NP"];

    assert.throws(
      () => validateDataset(invalid),
      /preferredAttachments must also be acceptable/,
    );
  });

  it("evaluates top-ranked readings while keeping ambiguity and coverage visible", () => {
    const report = evaluateDataset(dataset);
    const softLogic = report.splits.showcase.sLTN;
    const boostedTrees = report.splits.showcase.XGBoost;
    const fga = report.splits.showcase.FGA;

    assert.strictEqual(report.purpose, "showcase");
    assert.strictEqual(softLogic.exampleCount, 3);
    assert.strictEqual(softLogic.covered, 3);
    assert.strictEqual(softLogic.coverage, 1);
    assert.strictEqual(softLogic.top1AcceptableAccuracy, 1);
    assert.strictEqual(softLogic.preferredExampleCount, 2);
    assert.strictEqual(softLogic.preferredCovered, 2);
    assert.strictEqual(softLogic.preferredAccuracy, 1);
    assert.strictEqual(softLogic.unsupported.length, 0);
    assert.strictEqual(boostedTrees.coverage, 1);
    assert.strictEqual(fga.coverage, 1);
  });

  it("reports unsupported examples instead of hiding parser coverage gaps", () => {
    const withUnsupportedExample = cloneDataset();
    withUnsupportedExample.examples.push({
      ...withUnsupportedExample.examples[0],
      id: "outside-current-lexicon",
      text: "John saw the man beside the telescope.",
      acceptableAttachments: [["VP"]],
      preferredAttachments: ["VP"],
    });

    const report = evaluateDataset(withUnsupportedExample);
    const engineReport = report.splits.showcase.sLTN;
    assert.strictEqual(engineReport.covered, 3);
    assert.strictEqual(engineReport.coverage, 0.75);
    assert.strictEqual(engineReport.unsupported[0].id, "outside-current-lexicon");
    assert.match(engineReport.unsupported[0].error, /lexicon does not include "beside"/);
  });

  it("generates reproducible, group-split synthetic development examples", () => {
    const generated = generateDataset();
    const groups = new Map();
    for (const example of generated.examples) {
      const previousSplit = groups.get(example.groupId);
      assert(!previousSplit || previousSplit === example.split);
      groups.set(example.groupId, example.split);
    }

    assert.strictEqual(generated.examples.length, 48);
    assert.deepStrictEqual(generated, generateDataset());
    assert.strictEqual(validateDataset(generated), true);
    assert.deepStrictEqual(
      new Set(generated.examples.map(({ split }) => split)),
      new Set(["train", "validation", "test"]),
    );
    assert(generated.examples.every((example) =>
      example.annotationType === "synthetic-scene"
    ));
  });
});
