import argparse
import json
import platform
from collections import defaultdict
from pathlib import Path

import numpy as np
import sklearn
import xgboost
from sklearn.feature_extraction import DictVectorizer
from sklearn.metrics import accuracy_score, roc_auc_score
from xgboost import XGBClassifier


def load_rows(path):
    rows = []
    with path.open(encoding="utf-8") as source:
        for line_number, line in enumerate(source, start=1):
            try:
                row = json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(f"Malformed JSON in {path}:{line_number}: {error}") from error
            if row.get("annotation_type") != "treebank-syntactic":
                raise ValueError(f"Unexpected annotation type in {path}:{line_number}.")
            if row.get("label") not in (0, 1) or not isinstance(row.get("features"), dict):
                raise ValueError(f"Invalid candidate row in {path}:{line_number}.")
            rows.append(row)
    if not rows:
        raise ValueError(f"No training rows found in {path}.")
    return rows


def paired_attachment_accuracy(rows, probabilities):
    grouped = defaultdict(list)
    for row, probability in zip(rows, probabilities):
        grouped[row["example_id"]].append((probability, row))

    correct = 0
    for example_id, candidates in grouped.items():
        if len(candidates) != 2 or sum(row["label"] for _, row in candidates) != 1:
            raise ValueError(f"{example_id} must have exactly two candidates and one gold label.")
        ranked = sorted(
            candidates,
            key=lambda item: (-item[0], item[1]["candidate_attachment"]),
        )
        if ranked[0][1]["label"] == 1:
            correct += 1
    return correct / len(grouped), len(grouped)


def evaluate(model, vectorizer, rows):
    features = vectorizer.transform([row["features"] for row in rows])
    labels = np.asarray([row["label"] for row in rows])
    probabilities = model.predict_proba(features)[:, 1]
    top1, examples = paired_attachment_accuracy(rows, probabilities)
    return {
        "candidateAccuracy": float(accuracy_score(labels, probabilities >= 0.5)),
        "candidateAuc": float(roc_auc_score(labels, probabilities)),
        "top1AttachmentAccuracy": top1,
        "attachmentExamples": examples,
        "candidateRows": len(rows),
    }


def main():
    parser = argparse.ArgumentParser(
        description="Train and evaluate a real XGBoost PP-attachment baseline on local EWT features."
    )
    parser.add_argument("--data-dir", type=Path, default=Path("training/output/ewt"))
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("training/output/xgboost-ewt"),
    )
    args = parser.parse_args()

    train_rows = load_rows(args.data_dir / "ewt-train.jsonl")
    validation_rows = load_rows(args.data_dir / "ewt-validation.jsonl")
    test_rows = load_rows(args.data_dir / "ewt-test.jsonl")
    vectorizer = DictVectorizer(sparse=True)
    train_x = vectorizer.fit_transform([row["features"] for row in train_rows])
    validation_x = vectorizer.transform([row["features"] for row in validation_rows])
    train_y = np.asarray([row["label"] for row in train_rows])
    validation_y = np.asarray([row["label"] for row in validation_rows])

    model = XGBClassifier(
        objective="binary:logistic",
        eval_metric="logloss",
        n_estimators=500,
        max_depth=5,
        learning_rate=0.05,
        min_child_weight=2,
        subsample=0.9,
        colsample_bytree=0.9,
        reg_lambda=1.0,
        random_state=2026,
        n_jobs=4,
        tree_method="hist",
        early_stopping_rounds=40,
    )
    model.fit(
        train_x,
        train_y,
        eval_set=[(validation_x, validation_y)],
        verbose=False,
    )

    args.output_dir.mkdir(parents=True, exist_ok=True)
    model_path = args.output_dir / "model.json"
    model.save_model(model_path)
    vocabulary_path = args.output_dir / "feature-vocabulary.json"
    vocabulary_path.write_text(
        json.dumps(vectorizer.vocabulary_, sort_keys=True, indent=2) + "\n",
        encoding="utf-8",
    )
    metrics = {
        "validation": evaluate(model, vectorizer, validation_rows),
        "test": evaluate(model, vectorizer, test_rows),
    }
    metadata = {
        "model": "XGBoost",
        "task": "UD syntactic PP attachment: nominal vs verbal governor",
        "sourceDataset": "UD_English-EWT r2.19",
        "annotationType": "treebank-syntactic",
        "randomSeed": 2026,
        "bestIteration": int(model.best_iteration),
        "featureCount": len(vectorizer.vocabulary_),
        "trainingRows": len(train_rows),
        "validationRows": len(validation_rows),
        "testRows": len(test_rows),
        "python": platform.python_version(),
        "numpy": np.__version__,
        "scikitLearn": sklearn.__version__,
        "xgboost": xgboost.__version__,
        "metrics": metrics,
        "artifactFiles": [model_path.name, vocabulary_path.name],
        "distributionNotice": "Local-only artifact trained from EWT-derived features; review corpus terms before distribution.",
    }
    (args.output_dir / "metadata.json").write_text(
        json.dumps(metadata, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    main()
