import json
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path

from prepare_ewt import prepare


FIXTURE = """# sent_id = sentence-1
# text = She ate cake with a fork.
1\tShe\tshe\tPRON\tPRP\t_\t2\tnsubj\t_\t_
2\tate\teat\tVERB\tVBD\t_\t0\troot\t_\t_
3\tcake\tcake\tNOUN\tNN\t_\t2\tobj\t_\t_
4\twith\twith\tADP\tIN\t_\t6\tcase\t_\t_
5\ta\ta\tDET\tDT\t_\t6\tdet\t_\t_
6\tfork\tfork\tNOUN\tNN\t_\t2\tobl\t_\t_
7\t.\t.\tPUNCT\t.\t_\t2\tpunct\t_\t_

# sent_id = sentence-2
# text = The man arrived with a dog.
1\tThe\tthe\tDET\tDT\t_\t2\tdet\t_\t_
2\tman\tman\tNOUN\tNN\t_\t3\tnsubj\t_\t_
3\tarrived\tarrive\tVERB\tVBD\t_\t0\troot\t_\t_
4\twith\twith\tADP\tIN\t_\t6\tcase\t_\t_
5\ta\ta\tDET\tDT\t_\t6\tdet\t_\t_
6\tdog\tdog\tNOUN\tNN\t_\t2\tnmod\t_\t_
7\t.\t.\tPUNCT\t.\t_\t3\tpunct\t_\t_
"""


class PrepareEwtTests(unittest.TestCase):
    def test_extracts_governor_labels_without_emitting_sentences(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            corpus = root / "corpus"
            output = root / "output"
            corpus.mkdir()
            for filename in (
                "en_ewt-ud-train.conllu",
                "en_ewt-ud-dev.conllu",
                "en_ewt-ud-test.conllu",
            ):
                (corpus / filename).write_text(FIXTURE, encoding="utf-8")

            metadata = prepare(corpus, output)

            self.assertEqual(metadata["counts"], {
                "train": 4,
                "validation": 4,
                "test": 4,
            })
            rows = [
                json.loads(line)
                for line in (output / "ewt-train.jsonl").read_text(
                    encoding="utf-8"
                ).splitlines()
            ]
            labels = defaultdict(dict)
            for row in rows:
                labels[row["example_id"]][row["candidate_attachment"]] = row["label"]
            self.assertEqual(
                {tuple(sorted(candidate_labels.items())) for candidate_labels in labels.values()},
                {
                    (("NP", 0), ("VP", 1)),
                    (("NP", 1), ("VP", 0)),
                },
            )
            self.assertTrue(all("text" not in row for row in rows))
            self.assertNotIn("She ate cake", (output / "ewt-train.jsonl").read_text(
                encoding="utf-8"
            ))

if __name__ == "__main__":
    unittest.main()
