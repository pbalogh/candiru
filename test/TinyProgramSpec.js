if (!require.extensions[".ts"]) {
  require("ts-node").register({ project: "tsconfig.chart.json" });
}

const assert = require("assert");
const { runChart } = require("../src/demo");

describe("Tiny program chart demo", () => {
  it("executes declarations and prints each parse's evaluated result", () => {
    const result = runChart("program", "let price = 3 + 2 * 4; print price;");

    assert.strictEqual(result.candidates.length, 2);
    assert.deepStrictEqual(result.candidates[0].evaluated.value, [11]);
    assert.deepStrictEqual(result.candidates[1].evaluated.value, [20]);
  });

  it("evaluates statements in order and rejects undeclared variables", () => {
    const result = runChart(
      "program",
      "let base = 2; let answer = base ^ 3; print answer;"
    );
    assert.deepStrictEqual(result.candidates[0].evaluated.value, [8]);
    assert.throws(
      () => runChart("program", "print missing;"),
      /has not been declared/
    );
    assert.throws(
      () => runChart("program", "let value = 1; let value = 2;"),
      /already declared/
    );
  });
});
