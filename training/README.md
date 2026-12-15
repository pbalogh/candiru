# Local natural-language training

The demo's current sLTN and XGBoost options are still hand-authored prototypes. This directory contains the first offline training path; it does not change the browser demo or publish trained weights.

## EWT syntactic baseline

The real-corpus experiment uses the pinned [UD English Web Treebank r2.19](https://github.com/UniversalDependencies/UD_English-EWT/tree/r2.19). Its dependency annotations are CC BY-SA 4.0. The repository warns that underlying sentence texts may have separate third-party rights. Keep the cloned corpus, extracted lexical features, and trained artifacts local; do not commit or publish them without a separate rights review.

The corpus is locally present at `data/external/UD_English-EWT/` and is ignored by Git. To recreate it:

```sh
git clone --depth 1 --branch r2.19 https://github.com/UniversalDependencies/UD_English-EWT.git data/external/UD_English-EWT
```

The extractor derives NP-vs-VP attachment from the nominal governor's UD part of speech and emits lexical feature rows without full sentences:

```sh
python3 training/prepare_ewt.py
```

Create a separate local Python environment and train the XGBoost baseline:

```sh
python3 -m venv --system-site-packages training/.venv
training/.venv/bin/python -m pip install -r training/requirements.txt
training/.venv/bin/python -m training.train_xgboost
```

The training split fits the feature vocabulary and model, validation is used for early stopping, and the test split is evaluated once. Metrics measure candidate classification and top-ranked attachment accuracy on EWT's syntactic labels. They are not semantic-preference judgments and do not establish coverage by Candiru's current small grammar.

The first local run (Python 3.14.3, XGBoost 3.4.1) reached 85.4% top-ranked attachment accuracy on 1,539 held-out EWT examples (85.0% candidate accuracy; candidate ROC AUC 0.939). This is a syntactic NP-vs-VP baseline, not a result for semantic interpretation. On macOS, XGBoost may also require the OpenMP runtime (`brew install libomp`).

Run the extractor's fixture tests without requiring the corpus or XGBoost:

```sh
python3 -m unittest discover -s training -p 'test_*.py'
```

## Synthetic development data

`npm run generate:language` creates a deterministic, group-split set whose labels are intended readings from explicit templates. These labels are useful for pipeline tests and controlled experiments, not as human judgments or a natural-language benchmark.

## Structural LTN

The first project-specific structural-LTN experiment should score packed-chart readings, not replace the chart parser. Represent each candidate attachment with soft predicates for event-instrument compatibility, nominal-property compatibility, and attachment-role compatibility. Ground rules can reward `VP-attachment AND instrument-compatible` and `NP-attachment AND property-compatible`; use the product t-norm and standard negation as the initial, explicitly provisional formulation. Normalize reading scores to a distribution and fit the human probability targets with KL divergence, optionally adding weighted fuzzy-rule satisfaction as a regularizer. This is a tractable baseline, not a claim to reproduce any paper's exact architecture.

The annotations should capture calibrated posterior probabilities over readings, conditioned on the supplied context and the annotator's linguistic and world-knowledge priors. EWT's dependency labels cannot supply those semantic judgments, and synthetic scene labels are only development supervision. Keep semantic annotations in a separate dataset and do not mark probability labels complete until a person supplies them. Until that set exists, do not report an sLTN result or train semantic weights.

`data/natural-language/semantic-review-candidates.v1.json` is a small pilot set with explicit NP/VP paraphrases and contexts. One item now has a user-provided 60/40 NP/VP posterior; another has confirmed acceptable readings but still needs probabilities, and the final item is unreviewed. Obtain calibrated probabilities before converting the remaining items into training data. Three examples are enough to test the annotation format, not to train or evaluate a semantic model.

The lab's feedback form records ambiguous readings, context, parse-rule features, engine scores, and the user's NP/VP probability distribution in this browser's `localStorage`. Nothing is transmitted. Use **Export local archive** to download a versioned JSON file for offline analysis; it is not automatically merged into the repository or used to change model scores. Keep the synthetic, EWT-syntactic, and user-semantic data separate when evaluating statistical models.
