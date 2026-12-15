export type Attachment = "NP" | "VP";
export type LanguageEngine = "sLTN" | "XGBoost" | "FGA";

export interface SemanticFeedbackCandidate {
  attachment: Attachment;
  reading: string;
  interpretation: string;
  engineScore: number;
  parseRules: string[];
}

export interface SemanticFeedbackEntry {
  id: string;
  sentence: string;
  context: string;
  recordedAt: string;
  engine: LanguageEngine;
  candidates: SemanticFeedbackCandidate[];
  posteriorProbabilities: Record<Attachment, number>;
}

export interface SemanticFeedbackDataset {
  schemaVersion: 1;
  datasetId: "candiru-local-semantic-feedback-v1";
  entries: SemanticFeedbackEntry[];
}

export interface FeedbackStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const semanticFeedbackStorageKey = "candiru.semantic-feedback.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAttachment(value: unknown): value is Attachment {
  return value === "NP" || value === "VP";
}

function isPercentage(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= 0 && value <= 100;
}

function isEngine(value: unknown): value is LanguageEngine {
  return value === "sLTN" || value === "XGBoost" || value === "FGA";
}

function validateEntry(value: unknown, index: number): SemanticFeedbackEntry {
  if (!isRecord(value)) {
    throw new Error(`Feedback entry ${index + 1} must be an object.`);
  }
  const probabilities = value.posteriorProbabilities;
  if (
    !isRecord(probabilities) ||
    !isPercentage(probabilities.NP) ||
    !isPercentage(probabilities.VP) ||
    probabilities.NP + probabilities.VP !== 100
  ) {
    throw new Error(`Feedback entry ${index + 1} probabilities must be integers summing to 100.`);
  }
  if (
    typeof value.id !== "string" ||
    typeof value.sentence !== "string" ||
    value.sentence.trim() === "" ||
    typeof value.context !== "string" ||
    typeof value.recordedAt !== "string" ||
    !isEngine(value.engine) ||
    !Array.isArray(value.candidates)
  ) {
    throw new Error(`Feedback entry ${index + 1} has invalid metadata.`);
  }

  const candidates = value.candidates.map((candidate, candidateIndex) => {
    if (
      !isRecord(candidate) ||
      !isAttachment(candidate.attachment) ||
      typeof candidate.reading !== "string" ||
      typeof candidate.interpretation !== "string" ||
      typeof candidate.engineScore !== "number" ||
      !Number.isFinite(candidate.engineScore) ||
      !Array.isArray(candidate.parseRules)
    ) {
      throw new Error(
        `Feedback entry ${index + 1} candidate ${candidateIndex + 1} is invalid.`,
      );
    }
    const parseRules = candidate.parseRules.map((rule, ruleIndex) => {
      if (typeof rule !== "string") {
        throw new Error(
          `Feedback entry ${index + 1} candidate ${candidateIndex + 1} rule ${ruleIndex + 1} is invalid.`,
        );
      }
      return rule;
    });
    return {
      attachment: candidate.attachment,
      reading: candidate.reading,
      interpretation: candidate.interpretation,
      engineScore: candidate.engineScore,
      parseRules,
    };
  });
  if (
    candidates.length !== 2 ||
    new Set(candidates.map(({ attachment }) => attachment)).size !== 2
  ) {
    throw new Error(`Feedback entry ${index + 1} must contain one NP and one VP candidate.`);
  }

  return {
    id: value.id,
    sentence: value.sentence,
    context: value.context,
    recordedAt: value.recordedAt,
    engine: value.engine,
    candidates,
    posteriorProbabilities: {
      NP: probabilities.NP,
      VP: probabilities.VP,
    },
  };
}

export function parseSemanticFeedback(raw: string): SemanticFeedbackDataset {
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error(
      `The saved feedback cache is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.datasetId !== "candiru-local-semantic-feedback-v1" ||
    !Array.isArray(value.entries)
  ) {
    throw new Error("The saved feedback cache has an unsupported dataset format.");
  }
  return {
    schemaVersion: 1,
    datasetId: "candiru-local-semantic-feedback-v1",
    entries: value.entries.map(validateEntry),
  };
}

export function loadSemanticFeedback(storage: FeedbackStorage): SemanticFeedbackEntry[] {
  const raw = storage.getItem(semanticFeedbackStorageKey);
  return raw === null ? [] : parseSemanticFeedback(raw).entries;
}

export function saveSemanticFeedback(
  storage: FeedbackStorage,
  entry: SemanticFeedbackEntry,
): SemanticFeedbackEntry[] {
  const validated = validateEntry(entry, 0);
  const entries = loadSemanticFeedback(storage);
  const updated = [...entries, validated];
  const dataset: SemanticFeedbackDataset = {
    schemaVersion: 1,
    datasetId: "candiru-local-semantic-feedback-v1",
    entries: updated,
  };
  storage.setItem(semanticFeedbackStorageKey, JSON.stringify(dataset));
  return updated;
}

export function serializeSemanticFeedback(
  entries: SemanticFeedbackEntry[],
): string {
  const validated = entries.map(validateEntry);
  const dataset: SemanticFeedbackDataset = {
    schemaVersion: 1,
    datasetId: "candiru-local-semantic-feedback-v1",
    entries: validated,
  };
  return `${JSON.stringify(dataset, null, 2)}\n`;
}
