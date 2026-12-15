const fs = require("fs");
const path = require("path");

require("ts-node").register({
  project: path.resolve(__dirname, "../tsconfig.chart.json"),
});

const {
  parseNaturalLanguage,
} = require("../src/experimental/natural-language");

const engines = ["sLTN", "XGBoost", "FGA"];
const attachmentTypes = new Set(["NP", "VP"]);
const splits = new Set(["train", "validation", "test", "showcase"]);
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameAttachments(left, right) {
  return left.length === right.length &&
    left.every((attachment, index) => attachment === right[index]);
}

function validateDataset(dataset) {
  const errors = [];
  if (!isObject(dataset)) {
    throw new Error("Dataset must be a JSON object.");
  }
  if (dataset.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (typeof dataset.datasetId !== "string" ||
      !idPattern.test(dataset.datasetId)) {
    errors.push("datasetId must be a lowercase hyphenated identifier");
  }
  if (!["showcase", "synthetic-development", "corpus-benchmark"].includes(dataset.purpose)) {
    errors.push("purpose is not supported");
  }
  if (typeof dataset.license !== "string" || !dataset.license.trim()) {
    errors.push("license must be a non-empty string");
  }
  if (typeof dataset.description !== "string" || !dataset.description.trim()) {
    errors.push("description must be a non-empty string");
  }
  if (!Array.isArray(dataset.examples) || dataset.examples.length === 0) {
    errors.push("examples must be a non-empty array");
  }
  if (errors.length) throw new Error(`Invalid dataset: ${errors.join("; ")}`);

  const ids = new Set();
  const groupSplits = new Map();
  for (const [index, example] of dataset.examples.entries()) {
    const prefix = `examples[${index}]`;
    if (!isObject(example)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    if (typeof example.id !== "string" || !idPattern.test(example.id)) {
      errors.push(`${prefix}.id must be a lowercase hyphenated identifier`);
    } else if (ids.has(example.id)) {
      errors.push(`${prefix}.id duplicates "${example.id}"`);
    } else {
      ids.add(example.id);
    }
    if (typeof example.text !== "string" || !example.text.trim()) {
      errors.push(`${prefix}.text must be a non-empty string`);
    }
    if (!splits.has(example.split)) {
      errors.push(`${prefix}.split is not supported`);
    } else if (
      dataset.purpose === "showcase" && example.split !== "showcase"
    ) {
      errors.push(`${prefix}.split must be showcase in a showcase dataset`);
    } else if (
      dataset.purpose !== "showcase" && example.split === "showcase"
    ) {
      errors.push(`${prefix}.split cannot be showcase in a training dataset`);
    }
    if (example.groupId !== undefined &&
        (typeof example.groupId !== "string" || !example.groupId.trim())) {
      errors.push(`${prefix}.groupId must be a non-empty string`);
    } else if (example.groupId !== undefined && splits.has(example.split)) {
      const previousSplit = groupSplits.get(example.groupId);
      if (previousSplit && previousSplit !== example.split) {
        errors.push(`${prefix}.groupId "${example.groupId}" crosses dataset splits`);
      } else {
        groupSplits.set(example.groupId, example.split);
      }
    }
    if (!isObject(example.source) ||
        !["project-authored", "synthetic", "external"].includes(example.source.kind) ||
        typeof example.source.license !== "string" ||
        !example.source.license.trim()) {
      errors.push(`${prefix}.source must identify its kind and license`);
    } else if (
      ["external", "synthetic"].includes(example.source.kind) &&
      (typeof example.source.reference !== "string" ||
        !example.source.reference.trim())
    ) {
      errors.push(`${prefix}.source.reference is required for synthetic or external data`);
    }
    if (![
      "curated-acceptable-set",
      "synthetic-scene",
      "treebank-syntactic",
      "human-semantic-judgment",
    ].includes(example.annotationType)) {
      errors.push(`${prefix}.annotationType is not supported`);
    }
    if (typeof example.rationale !== "string" || !example.rationale.trim()) {
      errors.push(`${prefix}.rationale must be a non-empty string`);
    }
    if (!Array.isArray(example.acceptableAttachments) ||
        example.acceptableAttachments.length === 0) {
      errors.push(`${prefix}.acceptableAttachments must contain a reading`);
      continue;
    }
    const invalidSet = (set) =>
      !Array.isArray(set) ||
      set.some((attachment) => !attachmentTypes.has(attachment));
    if (example.acceptableAttachments.some(invalidSet)) {
      errors.push(`${prefix}.acceptableAttachments contains an invalid attachment set`);
      continue;
    }
    if (example.preferredAttachments !== undefined) {
      if (invalidSet(example.preferredAttachments)) {
        errors.push(`${prefix}.preferredAttachments is invalid`);
      } else if (!example.acceptableAttachments.some((set) =>
        sameAttachments(set, example.preferredAttachments)
      )) {
        errors.push(`${prefix}.preferredAttachments must also be acceptable`);
      }
    }
  }
  if (errors.length) throw new Error(`Invalid dataset: ${errors.join("; ")}`);
  return true;
}

function getAttachmentSignature(tree) {
  const attachments = [];
  const visit = (node) => {
    if (!node || typeof node !== "object" || !Array.isArray(node.children)) {
      throw new Error("Parse tree contains a malformed node.");
    }
    if (node.ruleId === "noun-pp-attachment") {
      attachments.push({ start: node.start, end: node.end, type: "NP" });
    } else if (node.ruleId === "vp-pp-attachment") {
      attachments.push({ start: node.start, end: node.end, type: "VP" });
    }
    for (const child of node.children) {
      if (child && typeof child === "object" && "ruleId" in child) visit(child);
    }
  };
  visit(tree);
  attachments.sort((left, right) =>
    left.start - right.start || left.end - right.end
  );
  return attachments.map(({ type }) => type);
}

function evaluateDataset(dataset) {
  validateDataset(dataset);
  const report = {
    schemaVersion: dataset.schemaVersion,
    datasetId: dataset.datasetId,
    purpose: dataset.purpose,
    exampleCount: dataset.examples.length,
    splits: {},
  };

  for (const split of [...new Set(dataset.examples.map(({ split }) => split))]) {
    const examples = dataset.examples.filter((example) => example.split === split);
    report.splits[split] = {};
    for (const engine of engines) {
      let covered = 0;
      let acceptableCorrect = 0;
      let preferredCovered = 0;
      let preferredCorrect = 0;
      let truncated = 0;
      const unsupported = [];

      for (const example of examples) {
        let result;
        try {
          result = parseNaturalLanguage(example.text, engine);
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          unsupported.push({ id: example.id, error: error.message });
          continue;
        }
        if (result.candidates.length === 0) {
          unsupported.push({ id: example.id, error: "No candidate readings were produced." });
          continue;
        }
        covered += 1;
        if (result.truncated) truncated += 1;
        const predicted = getAttachmentSignature(result.candidates[0].tree);
        if (example.acceptableAttachments.some((set) =>
          sameAttachments(set, predicted)
        )) {
          acceptableCorrect += 1;
        }
        if (example.preferredAttachments !== undefined) {
          preferredCovered += 1;
          if (sameAttachments(example.preferredAttachments, predicted)) {
            preferredCorrect += 1;
          }
        }
      }

      report.splits[split][engine] = {
        exampleCount: examples.length,
        covered,
        coverage: examples.length === 0 ? null : covered / examples.length,
        top1AcceptableCount: acceptableCorrect,
        top1AcceptableAccuracy: covered === 0 ? null : acceptableCorrect / covered,
        preferredExampleCount: examples.filter(
          (example) => example.preferredAttachments !== undefined,
        ).length,
        preferredCovered,
        preferredAccuracy: preferredCovered === 0
          ? null
          : preferredCorrect / preferredCovered,
        truncated,
        unsupported,
      };
    }
  }
  return report;
}

function main() {
  const datasetPath = process.argv[2] ||
    path.resolve(__dirname, "../data/natural-language/showcase.v1.json");
  let dataset;
  try {
    dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read dataset "${datasetPath}": ${error.message}`);
  }
  console.log(JSON.stringify(evaluateDataset(dataset), null, 2));
}

if (require.main === module) main();

module.exports = {
  evaluateDataset,
  getAttachmentSignature,
  validateDataset,
};
