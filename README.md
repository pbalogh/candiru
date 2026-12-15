# Candiru

Candiru is a small parser project with a local interactive lab for boolean expressions, arithmetic, a tiny programming language, and an XML subset. All four modes use the experimental TypeScript span-based chart parser.

## Run locally

```sh
npm install
npm test
npm run build
npm start
```

Open the local address printed by `http-server` (usually `http://localhost:8080`). The demo is self-contained and does not send expressions to a server. `npm run build` type-checks the TypeScript application and experiment, bundles the demo, and refreshes the static files in `build/` and the root-level local bundle.

## Parser lab

- **Boolean:** `AND`, `OR`, `XOR`, and `NOT` (or `&&`, `||`, `^`, and `!`), parentheses, and boolean literals. Variable chips toggle the current evaluation state.
- **Arithmetic:** addition, subtraction, multiplication, division, exponentiation, and parentheses. Decimal literals are preserved during evaluation.
- **Programming:** sequential `let` bindings, `print` statements, variables, and arithmetic expressions.
- **XML subset:** one root element with ASCII names, nested and empty elements, text, comments, quoted attributes, and predefined or numeric character references. The chart parses recursive structure; a post-parse constraint check enforces matching start/end tag names and unique attributes. DTDs, processing instructions, declared entities, and namespace resolution are not implemented.

The chart parser keeps multiple derivations in a packed forest rather than committing to one reduction order. A separate linear feature scorer exposes the rule, precedence, and associativity evidence used to rank parses, and supports traceable updates from explicit parse preferences. The prototype rejects empty productions and cyclic unit productions; bounded parse enumeration reports when it truncates results.

Preference updates stay in memory for the current page session; they are not persisted or sent to a server.

Syntax and tokenization errors are displayed in the editor. Use the mode's run button or press `Ctrl+Enter` / `⌘+Enter` to parse or evaluate.

## Project layout

- `src/experimental/chart-parser.ts` contains the span chart, packed forest, bounded derivation enumeration, and feature scorer.
- `src/experimental/xml-parser.ts` defines the supported XML grammar, scanner, and post-parse well-formedness constraints.
- `src/demo.ts` connects the parser modes to the UI and draws native SVG parse trees.
- `src/lexer.js`, `src/parser.js`, and the visitor/factory modules contain the original parser retained for its existing tests and reference implementation.
- `index.html` and `css/style.css` are the local app shell and styles; generated static copies are under `build/`.

## Tests and development

`npm test` runs the legacy specs and the focused chart-parser specs. Use `npm run test:chart` for just the chart tests, `npm run typecheck` for the application, and `npm run typecheck:chart` for the experiment. `npm run watch` rebuilds the demo when source files change.
