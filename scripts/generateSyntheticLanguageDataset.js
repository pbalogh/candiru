const fs = require("fs");
const path = require("path");

const subjects = ["John", "Maya", "The astronomer"];
const verbs = ["saw", "observed"];
const objects = ["man", "astronomer"];
const ppScenarios = [
  {
    noun: "telescope",
    attachment: "VP",
    rationale: "Generated with the telescope as an instrument of the event.",
  },
  {
    noun: "binoculars",
    attachment: "VP",
    rationale: "Generated with binoculars as an instrument of the event.",
  },
  {
    noun: "hat",
    attachment: "NP",
    rationale: "Generated with the hat as a property of the person-denoting noun phrase.",
  },
  {
    noun: "badge",
    attachment: "NP",
    rationale: "Generated with the badge as a property of the person-denoting noun phrase.",
  },
];

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function stableHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function splitForGroup(groupId) {
  const bucket = stableHash(groupId) % 100;
  if (bucket < 70) return "train";
  if (bucket < 85) return "validation";
  return "test";
}

function generateDataset() {
  const examples = [];
  for (const subject of subjects) {
    for (const verb of verbs) {
      for (const object of objects) {
        const groupId = slug(`${subject}-${verb}-${object}`);
        const split = splitForGroup(groupId);
        for (const scenario of ppScenarios) {
          const id = slug(`${groupId}-with-${scenario.noun}`);
          const attachment = scenario.attachment;
          examples.push({
            id,
            groupId,
            text: `${subject} ${verb} the ${object} with the ${scenario.noun}.`,
            split,
            source: {
              kind: "synthetic",
              reference: "scripts/generateSyntheticLanguageDataset.js@1",
              license: "ISC",
            },
            annotationType: "synthetic-scene",
            acceptableAttachments: [[attachment]],
            preferredAttachments: [attachment],
            rationale: `${scenario.rationale} This is a generated intended reading, not a human judgment or a treebank gold label.`,
          });
        }
      }
    }
  }
  return {
    schemaVersion: 1,
    datasetId: "candiru-synthetic-attachment-v1",
    purpose: "synthetic-development",
    license: "ISC",
    description: "Deterministically generated controlled-English examples. Labels encode intended scenes; they are development data, not evidence of natural-language generalization.",
    examples,
  };
}

function main() {
  const outputPath = process.argv[2] ||
    path.resolve(__dirname, "../data/natural-language/synthetic.v1.json");
  const dataset = generateDataset();
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(dataset, null, 2)}\n`);
  const splits = dataset.examples.reduce((counts, example) => {
    counts[example.split] = (counts[example.split] || 0) + 1;
    return counts;
  }, {});
  console.log(JSON.stringify({
    datasetId: dataset.datasetId,
    outputPath,
    exampleCount: dataset.examples.length,
    splitCounts: splits,
  }, null, 2));
}

if (require.main === module) main();

module.exports = { generateDataset, splitForGroup };
