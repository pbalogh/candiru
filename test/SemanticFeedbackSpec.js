require("ts-node").register({ project: "tsconfig.chart.json" });

const assert = require("assert");
const {
  loadSemanticFeedback,
  saveSemanticFeedback,
  serializeSemanticFeedback,
  semanticFeedbackStorageKey,
} = require("../src/experimental/semantic-feedback");

class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, value);
  }
}

function feedbackEntry(probabilities = { NP: 60, VP: 40 }) {
  return {
    id: "feedback-1",
    sentence: "John saw the man with the telescope.",
    context: "John picked up and looked through the telescope.",
    recordedAt: "2026-03-15T12:00:00.000Z",
    engine: "sLTN",
    candidates: [
      {
        attachment: "NP",
        reading: "NP parse",
        interpretation: "man with telescope",
        engineScore: 0.6,
        parseRules: ["sentence", "noun-pp-attachment"],
      },
      {
        attachment: "VP",
        reading: "VP parse",
        interpretation: "instrument=telescope",
        engineScore: 0.7,
        parseRules: ["sentence", "vp-pp-attachment"],
      },
    ],
    posteriorProbabilities: probabilities,
  };
}

describe("Local semantic feedback archive", () => {
  it("persists validated posterior judgments and exports a versioned dataset", () => {
    const storage = new MemoryStorage();

    const saved = saveSemanticFeedback(storage, feedbackEntry());
    const restored = loadSemanticFeedback(storage);
    const exported = JSON.parse(serializeSemanticFeedback(restored));

    assert.strictEqual(saved.length, 1);
    assert.strictEqual(restored[0].posteriorProbabilities.NP, 60);
    assert.strictEqual(restored[0].posteriorProbabilities.VP, 40);
    assert.strictEqual(exported.schemaVersion, 1);
    assert.strictEqual(exported.entries[0].context, feedbackEntry().context);
    assert(storage.getItem(semanticFeedbackStorageKey));
  });

  it("rejects probabilities that are not integer percentages summing to 100", () => {
    assert.throws(
      () => saveSemanticFeedback(new MemoryStorage(), feedbackEntry({ NP: 60, VP: 30 })),
      /probabilities must be integers summing to 100/,
    );
    assert.throws(
      () => saveSemanticFeedback(new MemoryStorage(), feedbackEntry({ NP: 60.5, VP: 39.5 })),
      /probabilities must be integers summing to 100/,
    );
  });

  it("surfaces malformed or unsupported local cache data", () => {
    const storage = new MemoryStorage();
    storage.setItem(semanticFeedbackStorageKey, "{");
    assert.throws(() => loadSemanticFeedback(storage), /not valid JSON/);

    storage.setItem(semanticFeedbackStorageKey, JSON.stringify({
      schemaVersion: 99,
      datasetId: "unknown",
      entries: [],
    }));
    assert.throws(() => loadSemanticFeedback(storage), /unsupported dataset format/);
  });
});
