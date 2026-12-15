import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path


NOMINAL_POS = {"NOUN", "PROPN", "PRON"}
VERBAL_POS = {"VERB", "AUX"}
SPLITS = {
    "train": "en_ewt-ud-train.conllu",
    "validation": "en_ewt-ud-dev.conllu",
    "test": "en_ewt-ud-test.conllu",
}
SOURCE_COMMIT = "6b021622f3ab7902730f313fa5955a8b8cdd52b8"


def parse_sentences(path):
    sentence_id = None
    tokens = []

    def finish():
        nonlocal sentence_id, tokens
        if tokens:
            yield sentence_id or f"{path.stem}-{len(tokens)}", tokens
        sentence_id = None
        tokens = []

    with path.open(encoding="utf-8") as source:
        for line in source:
            line = line.rstrip("\n")
            if line.startswith("# sent_id = "):
                sentence_id = line.partition("=")[2].strip()
            elif line.startswith("#") or line == "":
                if line == "":
                    yield from finish()
            else:
                fields = line.split("\t")
                if len(fields) != 10:
                    raise ValueError(f"Malformed CoNLL-U row in {path.name}.")
                if "-" in fields[0] or "." in fields[0]:
                    continue
                tokens.append({
                    "id": int(fields[0]),
                    "form": fields[1],
                    "lemma": fields[2].lower(),
                    "upos": fields[3],
                    "head": int(fields[6]),
                    "deprel": fields[7],
                })
    yield from finish()


def distance_bucket(distance):
    if distance <= 2:
        return "0-2"
    if distance <= 5:
        return "3-5"
    return "6+"


def nearest_preceding(tokens, position, accepted_pos):
    for token in reversed(tokens):
        if token["id"] < position and token["upos"] in accepted_pos:
            return token
    return None


def candidate_features(tokens, nominal_head, verbal_head, pp_head, prep, attachment):
    candidate_head = nominal_head if attachment == "NP" else verbal_head
    candidate_head = candidate_head or {"lemma": "__none__", "upos": "NONE", "id": pp_head["id"]}
    verb_lemma = verbal_head["lemma"] if verbal_head else "__none__"
    noun_lemma = nominal_head["lemma"] if nominal_head else "__none__"
    pp_lemma = pp_head["lemma"] or pp_head["form"].lower()
    candidate_lemma = candidate_head["lemma"] or candidate_head["form"].lower()
    return {
        "candidate_attachment": attachment,
        "candidate_head_lemma": candidate_lemma,
        "candidate_head_upos": candidate_head["upos"],
        "candidate_head_distance": distance_bucket(abs(candidate_head["id"] - pp_head["id"])),
        "verb_lemma": verb_lemma,
        "noun_lemma": noun_lemma,
        "preposition": prep,
        "pp_head_lemma": pp_lemma,
        "pp_head_upos": pp_head["upos"],
        "verb_preposition": f"{verb_lemma}|{prep}",
        "noun_preposition": f"{noun_lemma}|{prep}",
        "preposition_pp_head": f"{prep}|{pp_lemma}",
        "verb_pp_head": f"{verb_lemma}|{pp_lemma}",
        "noun_pp_head": f"{noun_lemma}|{pp_lemma}",
    }


def extract_examples(sentence_id, tokens, split, counters):
    by_id = {token["id"]: token for token in tokens}
    children = defaultdict(list)
    for token in tokens:
        children[token["head"]].append(token)

    for pp_head in tokens:
        if pp_head["deprel"].split(":", 1)[0] not in {"nmod", "obl"}:
            continue
        case_markers = [
            child for child in children[pp_head["id"]]
            if child["deprel"] == "case" and child["upos"] == "ADP"
        ]
        if not case_markers:
            continue
        governor = by_id.get(pp_head["head"])
        if governor is None:
            counters["missing_governor"] += 1
            continue
        if governor["upos"] in NOMINAL_POS:
            gold_attachment = "NP"
        elif governor["upos"] in VERBAL_POS:
            gold_attachment = "VP"
        else:
            counters["unsupported_governor_pos"] += 1
            continue

        nominal_head = governor if governor["upos"] in NOMINAL_POS else nearest_preceding(
            tokens, pp_head["id"], NOMINAL_POS
        )
        verbal_head = governor if governor["upos"] in VERBAL_POS else nearest_preceding(
            tokens, pp_head["id"], VERBAL_POS
        )
        prep = " ".join(
            child["lemma"] or child["form"].lower()
            for child in sorted(case_markers, key=lambda item: item["id"])
        )
        example_id = f"{split}:{sentence_id}:pp{pp_head['id']}"
        group_id = f"{split}:{sentence_id}"

        for attachment in ("NP", "VP"):
            yield {
                "example_id": example_id,
                "group_id": group_id,
                "split": split,
                "annotation_type": "treebank-syntactic",
                "candidate_attachment": attachment,
                "label": int(attachment == gold_attachment),
                "features": candidate_features(
                    tokens, nominal_head, verbal_head, pp_head, prep, attachment
                ),
            }
        counters[f"gold_{gold_attachment}"] += 1


def prepare(corpus_dir, output_dir):
    output_dir.mkdir(parents=True, exist_ok=True)
    split_counts = {}
    counters = Counter()
    for split, filename in SPLITS.items():
        source = corpus_dir / filename
        if not source.is_file():
            raise FileNotFoundError(
                f"Missing {source}. Fetch the pinned UD_English-EWT release first."
            )
        output_path = output_dir / f"ewt-{split}.jsonl"
        count = 0
        with output_path.open("w", encoding="utf-8") as output:
            for sentence_id, tokens in parse_sentences(source):
                for example in extract_examples(sentence_id, tokens, split, counters):
                    output.write(json.dumps(example, ensure_ascii=True) + "\n")
                    count += 1
        split_counts[split] = count

    metadata = {
        "dataset": "UD_English-EWT",
        "release": "r2.19",
        "sourceCommit": SOURCE_COMMIT,
        "sourceUrl": "https://github.com/UniversalDependencies/UD_English-EWT",
        "annotationLicense": "CC BY-SA 4.0",
        "sourceTextNotice": "Underlying sentence texts may have separate third-party rights; this preparation output omits full sentences and must remain local.",
        "label": "PP nominal attaches to a nominal governor (NP) or verbal governor (VP), derived from UD dependencies.",
        "counts": split_counts,
        "extractionNotes": dict(counters),
    }
    (output_dir / "metadata.json").write_text(
        json.dumps(metadata, indent=2) + "\n",
        encoding="utf-8",
    )
    return metadata


def main():
    parser = argparse.ArgumentParser(
        description="Extract local, feature-only PP attachment rows from UD English EWT."
    )
    parser.add_argument(
        "--corpus-dir",
        type=Path,
        default=Path("data/external/UD_English-EWT"),
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("training/output/ewt"),
    )
    args = parser.parse_args()
    metadata = prepare(args.corpus_dir, args.output_dir)
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    main()
