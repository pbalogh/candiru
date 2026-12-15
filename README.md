# Candiru

Candiru is a deterministic, bottom-up parser with one-token lookahead. Its interactive parser lab makes the parse tree visible for boolean expressions, arithmetic, and XML.

## Run the demo

```sh
npm install
npm test
npm run build
npm start
```

Open the local address printed by `http-server` (usually `http://localhost:8080`). The demo is self-contained and does not send expressions to a server. `npm run build` type-checks the TypeScript entry and app, bundles the parser, and refreshes the static files in `build/` for the repository's existing GitHub Pages workflow. It also writes the local bundle used by the root `index.html`.

## Parser lab

- **Boolean:** `AND`, `OR`, `XOR`, and `NOT` (or `&&`, `||`, `^`, and `!`), parentheses, and boolean literals. Variable chips toggle the current evaluation state.
- **Arithmetic:** addition, subtraction, multiplication, division, exponentiation, and parentheses. Decimal literals are preserved during evaluation.
- **XML:** nested elements, text, comments, and quoted attributes. Opening and closing tag names are checked while parsing; select an element node to inspect its attributes.

The tree is built from the parser's visitor output. Syntax and tokenization errors are displayed in the editor instead of being hidden in a browser alert or console message. Use **Parse expression** or press `Ctrl+Enter` / `⌘+Enter` to evaluate.

## Project layout

- `src/index.ts` is the TypeScript browser entry point and re-exports `Lexer` and `Parser`.
- `src/demo.ts` defines the three demo grammars, connects the parser and visitors to the UI, and draws the parse tree.
- `src/lexer.js`, `src/parser.js`, and the visitor/factory modules contain the parser engine used by the demo.
- `index.html` and `css/style.css` are the local app shell and styles; the generated Pages-ready copy is under `build/`.

The original parser is intentionally small: token definitions are ordered regexes, grammar rules are ordered reductions, and visitors can inspect a reduction during parsing or traverse the final tree. For example, an evaluation visitor can be applied to the root symbol:

```js
parseTree[0].visit(visitor);
```

## Tests and development

`npm test` runs the Mocha specs, including boolean truth-table cases, arithmetic precedence, XML structure, and visitor behavior. `npm run typecheck` checks the TypeScript app without emitting files. `npm run watch` rebuilds the demo when source files change.
