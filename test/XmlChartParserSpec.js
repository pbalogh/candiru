if (!require.extensions[".ts"]) {
  require("ts-node").register({ project: "tsconfig.chart.json" });
}

const assert = require("assert");
const { parseXmlDocument, scanXmlTokens } = require("../src/experimental/xml-parser");

describe("XML chart parser experiment", () => {
  it("exposes scanner tokens and source ranges for inspection", () => {
    const tokens = scanXmlTokens("<r>x</r>");

    assert.deepStrictEqual(
      tokens.map(({ type, text, sourceStart, sourceEnd }) => ({
        type,
        text,
        sourceStart,
        sourceEnd,
      })),
      [
        { type: "LT", text: "<", sourceStart: 0, sourceEnd: 1 },
        { type: "NAME", text: "r", sourceStart: 1, sourceEnd: 2 },
        { type: "GT", text: ">", sourceStart: 2, sourceEnd: 3 },
        { type: "TEXT", text: "x", sourceStart: 3, sourceEnd: 4 },
        { type: "LT", text: "<", sourceStart: 4, sourceEnd: 5 },
        { type: "SLASH", text: "/", sourceStart: 5, sourceEnd: 6 },
        { type: "NAME", text: "r", sourceStart: 6, sourceEnd: 7 },
        { type: "GT", text: ">", sourceStart: 7, sourceEnd: 8 },
      ]
    );
  });

  it("parses nested elements, attributes, text, comments, and references", () => {
    const result = parseXmlDocument(
      '<!--before--><library id="catalog"><book genre="science">A &amp; B<!-- note --><empty/></book></library><!--after-->'
    );

    assert.deepStrictEqual(result.tree, {
      name: "library",
      attributes: { id: "catalog" },
      children: [
        {
          name: "book",
          attributes: { genre: "science" },
          children: [
            { name: "text", value: "A & B" },
            { name: "comment", value: " note " },
            { name: "empty" },
          ],
        },
      ],
    });
    assert.strictEqual(result.forest.root.type, "XML_DOCUMENT");
    assert.ok(result.forest.tokens.some((token) => token.type === "COMMENT"));
  });

  it("accepts paired empty and self-closing elements", () => {
    const result = parseXmlDocument("<root><empty></empty><item id='1'/></root>");

    assert.deepStrictEqual(result.tree, {
      name: "root",
      children: [
        { name: "empty" },
        { name: "item", attributes: { id: "1" } },
      ],
    });
  });

  it("preserves special attribute names as ordinary data", () => {
    const result = parseXmlDocument('<root __proto__="safe"/>');

    assert.strictEqual(result.tree.attributes["__proto__"], "safe");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(result.tree.attributes, "__proto__"), true);
  });

  it("rejects mismatched opening and closing tag names", () => {
    assert.throws(
      () => parseXmlDocument("<root><item></root></item>"),
      /does not match closing tag/
    );
  });

  it("rejects duplicate attributes and unquoted values", () => {
    assert.throws(
      () => parseXmlDocument('<root id="one" id="two"/>'),
      /Duplicate attribute/
    );
    assert.throws(
      () => parseXmlDocument("<root id=one/>"),
      /must have a quoted value/
    );
  });

  it("rejects unsupported declarations and undeclared entity references", () => {
    assert.throws(
      () => parseXmlDocument("<!DOCTYPE root><root/>"),
      /outside this demo subset/
    );
    assert.throws(
      () => parseXmlDocument("<root>&custom;</root>"),
      /Unsupported XML entity reference/
    );
    assert.throws(
      () => parseXmlDocument("<root>&toString;</root>"),
      /Unsupported XML entity reference/
    );
  });
});
