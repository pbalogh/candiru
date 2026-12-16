/**
 * XML-subset experiment built on the shared chart parser. The grammar handles
 * recursive structure; a later validation pass checks constraints such as
 * matching tag names that context-free productions cannot express here.
 */

import {
  ChartParser,
  enumerateParses,
} from "./chart-parser";
import type {
  ChartToken,
  GrammarSymbol,
  ParseForest,
  ParseTree,
  ParseTreeChild,
  ProductionRule,
} from "./chart-parser";

export interface XmlTreeNode {
  name: string;
  value?: string;
  children?: XmlTreeNode[];
  attributes?: Record<string, string>;
}

export interface XmlParseResult {
  forest: ParseForest;
  tree: XmlTreeNode;
}

const terminal = (type: string): GrammarSymbol => ({ kind: "terminal", type });
const nonterminal = (type: string): GrammarSymbol => ({
  kind: "nonterminal",
  type,
});

// Names are token values, not grammar symbols. This lets the chart recognize
// nested element structure; opening/closing-name equality is checked later.
const xmlRules: ProductionRule[] = [
  { id: "document-element", lhs: "XML_DOCUMENT", rhs: [nonterminal("ELEMENT")] },
  {
    id: "document-leading-comments",
    lhs: "XML_DOCUMENT",
    rhs: [nonterminal("MISC"), nonterminal("ELEMENT")],
  },
  {
    id: "document-trailing-comments",
    lhs: "XML_DOCUMENT",
    rhs: [nonterminal("ELEMENT"), nonterminal("MISC")],
  },
  {
    id: "document-surrounding-comments",
    lhs: "XML_DOCUMENT",
    rhs: [nonterminal("MISC"), nonterminal("ELEMENT"), nonterminal("MISC")],
  },
  { id: "misc-comment", lhs: "MISC", rhs: [terminal("COMMENT")] },
  {
    id: "misc-append-comment",
    lhs: "MISC",
    rhs: [nonterminal("MISC"), terminal("COMMENT")],
  },
  {
    id: "empty-element",
    lhs: "ELEMENT",
    rhs: [nonterminal("START_TAG"), nonterminal("END_TAG")],
  },
  {
    id: "element-with-content",
    lhs: "ELEMENT",
    rhs: [
      nonterminal("START_TAG"),
      nonterminal("CONTENT"),
      nonterminal("END_TAG"),
    ],
  },
  {
    id: "self-closing-element",
    lhs: "ELEMENT",
    rhs: [terminal("LT"), terminal("NAME"), terminal("SLASH"), terminal("GT")],
  },
  {
    id: "self-closing-element-with-attributes",
    lhs: "ELEMENT",
    rhs: [
      terminal("LT"),
      terminal("NAME"),
      nonterminal("ATTRIBUTE_LIST"),
      terminal("SLASH"),
      terminal("GT"),
    ],
  },
  {
    id: "start-tag",
    lhs: "START_TAG",
    rhs: [terminal("LT"), terminal("NAME"), terminal("GT")],
  },
  {
    id: "start-tag-with-attributes",
    lhs: "START_TAG",
    rhs: [
      terminal("LT"),
      terminal("NAME"),
      nonterminal("ATTRIBUTE_LIST"),
      terminal("GT"),
    ],
  },
  {
    id: "end-tag",
    lhs: "END_TAG",
    rhs: [terminal("LT"), terminal("SLASH"), terminal("NAME"), terminal("GT")],
  },
  {
    id: "attribute-list-one",
    lhs: "ATTRIBUTE_LIST",
    rhs: [nonterminal("ATTRIBUTE")],
  },
  {
    id: "attribute-list-append",
    lhs: "ATTRIBUTE_LIST",
    rhs: [nonterminal("ATTRIBUTE_LIST"), nonterminal("ATTRIBUTE")],
  },
  {
    id: "attribute",
    lhs: "ATTRIBUTE",
    rhs: [
      terminal("NAME"),
      terminal("EQUALS"),
      terminal("ATTRIBUTE_VALUE"),
    ],
  },
  {
    id: "content-one",
    lhs: "CONTENT",
    rhs: [nonterminal("CONTENT_ITEM")],
  },
  {
    id: "content-append",
    lhs: "CONTENT",
    rhs: [nonterminal("CONTENT"), nonterminal("CONTENT_ITEM")],
  },
  {
    id: "text-item",
    lhs: "CONTENT_ITEM",
    rhs: [terminal("TEXT")],
  },
  {
    id: "comment-item",
    lhs: "CONTENT_ITEM",
    rhs: [terminal("COMMENT")],
  },
  {
    id: "element-item",
    lhs: "CONTENT_ITEM",
    rhs: [nonterminal("ELEMENT")],
  },
];

const namedReferences = new Map<string, string>([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

function isXmlCharacter(codePoint: number): boolean {
  // XML 1.0 permits tab, line feed, carriage return, and the listed Unicode
  // ranges. Surrogate code points and other control characters are excluded.
  return codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd ||
    (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
    (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
    (codePoint >= 0x10000 && codePoint <= 0x10ffff);
}

function assertXmlCharacters(value: string): void {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined || !isXmlCharacter(codePoint)) {
      throw new SyntaxError("The document contains a character not allowed in XML 1.0.");
    }
  }
}

function decodeReferences(value: string): string {
  // Decode only the five predefined names and numeric character references.
  // DTD-defined names are intentionally unsupported by this demonstration.
  let decoded = "";
  let cursor = 0;
  while (cursor < value.length) {
    const ampersand = value.indexOf("&", cursor);
    if (ampersand < 0) {
      decoded += value.slice(cursor);
      break;
    }
    decoded += value.slice(cursor, ampersand);
    const semicolon = value.indexOf(";", ampersand + 1);
    if (semicolon < 0) {
      throw new SyntaxError("XML entity references must end with a semicolon.");
    }
    const reference = value.slice(ampersand + 1, semicolon);
    let replacement = namedReferences.get(reference);
    if (replacement === undefined) {
      const numeric = reference.match(/^#(?:x([0-9a-f]+)|([0-9]+))$/i);
      if (!numeric) {
        throw new SyntaxError(`Unsupported XML entity reference &${reference};.`);
      }
      const codePoint = numeric[1]
        ? Number.parseInt(numeric[1], 16)
        : Number.parseInt(numeric[2], 10);
      if (!Number.isSafeInteger(codePoint) || !isXmlCharacter(codePoint)) {
        throw new SyntaxError(`Invalid XML character reference &${reference};.`);
      }
      replacement = String.fromCodePoint(codePoint);
    }
    decoded += replacement;
    cursor = semicolon + 1;
  }
  return decoded;
}

function isWhitespace(character: string): boolean {
  return character === " " || character === "\t" ||
    character === "\r" || character === "\n";
}

function readName(source: string, start: number): { name: string; end: number } {
  // This is the demo's ASCII XML-name subset, not the full Unicode Name rule.
  const match = source.slice(start).match(/^[A-Za-z_:][A-Za-z0-9._:-]*/);
  if (!match) {
    throw new SyntaxError(`Expected an XML name at position ${start}.`);
  }
  return { name: match[0], end: start + match[0].length };
}

export function scanXmlTokens(source: string): ChartToken[] {
  assertXmlCharacters(source);
  const tokens: ChartToken[] = [];
  const append = (type: string, start: number, end: number, text?: string): void => {
    tokens.push({
      type,
      text: text ?? source.slice(start, end),
      sourceStart: start,
      sourceEnd: end,
    });
  };
  // Depth distinguishes ignorable whitespace outside the document element
  // from text nodes inside it. The grammar later enforces one root element.
  let position = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  let depth = 0;

  while (position < source.length) {
    if (source.startsWith("<!--", position)) {
      const end = source.indexOf("-->", position + 4);
      if (end < 0) {
        throw new SyntaxError("Unterminated XML comment.");
      }
      if (source.slice(position + 4, end).includes("--")) {
        throw new SyntaxError("XML comments cannot contain '--'.");
      }
      append("COMMENT", position, end + 3);
      position = end + 3;
      continue;
    }

    if (source[position] !== "<") {
      const textStart = position;
      const nextTag = source.indexOf("<", position);
      position = nextTag < 0 ? source.length : nextTag;
      const text = source.slice(textStart, position);
      if (text.includes("]]>")) {
        throw new SyntaxError("The sequence ']]>' is not allowed in XML text.");
      }
      decodeReferences(text);
      // Outside the root, whitespace separates document miscellany and is
      // omitted; inside an element, whitespace is real character data.
      if (depth > 0 || !Array.from(text).every(isWhitespace)) {
        append("TEXT", textStart, position, text);
      }
      continue;
    }

    if (source.startsWith("<!", position) || source.startsWith("<?", position)) {
      throw new SyntaxError(
        "XML declarations, processing instructions, and DTDs are outside this demo subset.",
      );
    }

    const tagStart = position;
    append("LT", position, position + 1);
    position += 1;
    const isClosing = source[position] === "/";
    if (isClosing) {
      append("SLASH", position, position + 1);
      position += 1;
    }

    const tagName = readName(source, position);
    append("NAME", position, tagName.end, tagName.name);
    position = tagName.end;

    if (isClosing) {
      while (position < source.length && isWhitespace(source[position])) {
        position += 1;
      }
      if (source[position] !== ">") {
        throw new SyntaxError(`Expected '>' after closing tag at position ${tagStart}.`);
      }
      append("GT", position, position + 1);
      position += 1;
      depth -= 1;
      continue;
    }

    let selfClosing = false;
    while (position < source.length) {
      const beforeWhitespace = position;
      while (position < source.length && isWhitespace(source[position])) {
        position += 1;
      }
      const hadWhitespace = position > beforeWhitespace;
      if (source[position] === ">") {
        append("GT", position, position + 1);
        position += 1;
        break;
      }
      if (source[position] === "/" && source[position + 1] === ">") {
        append("SLASH", position, position + 1);
        append("GT", position + 1, position + 2);
        position += 2;
        selfClosing = true;
        break;
      }
      if (!hadWhitespace) {
        throw new SyntaxError(`Expected whitespace before an attribute at position ${position}.`);
      }

      const attributeName = readName(source, position);
      append("NAME", position, attributeName.end, attributeName.name);
      position = attributeName.end;
      while (position < source.length && isWhitespace(source[position])) {
        position += 1;
      }
      if (source[position] !== "=") {
        throw new SyntaxError(`Expected '=' after attribute ${attributeName.name}.`);
      }
      append("EQUALS", position, position + 1);
      position += 1;
      while (position < source.length && isWhitespace(source[position])) {
        position += 1;
      }

      const quote = source[position];
      if (quote !== '"' && quote !== "'") {
        throw new SyntaxError(`Attribute ${attributeName.name} must have a quoted value.`);
      }
      const valueStart = position + 1;
      const valueEnd = source.indexOf(quote, valueStart);
      if (valueEnd < 0) {
        throw new SyntaxError(`Unterminated value for attribute ${attributeName.name}.`);
      }
      const value = source.slice(valueStart, valueEnd);
      if (value.includes("<")) {
        throw new SyntaxError("XML attribute values cannot contain '<'.");
      }
      decodeReferences(value);
      // Keep the raw value after validating its references; the tree builder
      // decodes it when materializing the attribute value.
      append("ATTRIBUTE_VALUE", valueStart, valueEnd, value);
      position = valueEnd + 1;
    }

    if (source[position - 1] !== ">") {
      throw new SyntaxError(`Unterminated start tag <${tagName.name}>.`);
    }
    if (!selfClosing) {
      depth += 1;
    }
  }

  return tokens;
}

function isParseTree(child: ParseTreeChild): child is ParseTree {
  return "ruleId" in child;
}

function childTrees(tree: ParseTree): ParseTree[] {
  return tree.children.filter(isParseTree);
}

function childTree(tree: ParseTree, type: string): ParseTree | undefined {
  return childTrees(tree).find((child) => child.type === type);
}

function childToken(tree: ParseTree, type: string): ChartToken | undefined {
  return tree.children.find(
    (child): child is ChartToken => !isParseTree(child) && child.type === type,
  );
}

function descendantTrees(tree: ParseTree, type: string): ParseTree[] {
  const descendants: ParseTree[] = [];
  for (const child of childTrees(tree)) {
    if (child.type === type) {
      descendants.push(child);
    }
    descendants.push(...descendantTrees(child, type));
  }
  return descendants;
}

function attributeEntries(tree: ParseTree): Array<[string, string]> {
  return descendantTrees(tree, "ATTRIBUTE").map((attribute) => {
    const name = childToken(attribute, "NAME");
    const value = childToken(attribute, "ATTRIBUTE_VALUE");
    if (!name || !value) {
      throw new Error("Malformed attribute in the XML parse tree.");
    }
    return [name.text, decodeReferences(value.text)];
  });
}

function findSemanticError(tree: ParseTree): string | undefined {
  if (tree.type === "ELEMENT") {
    let tagName: string | undefined;
    if (
      tree.ruleId === "self-closing-element" ||
      tree.ruleId === "self-closing-element-with-attributes"
    ) {
      tagName = childToken(tree, "NAME")?.text;
      const seen = new Set<string>();
      for (const [name] of attributeEntries(tree)) {
        if (seen.has(name)) {
          return `Duplicate attribute "${name}" on <${tagName}>.`;
        }
        seen.add(name);
      }
    } else {
      // A context-free grammar cannot compare two token values. Do this
      // structural check on each candidate tree after parsing instead.
      const startTag = childTree(tree, "START_TAG");
      const endTag = childTree(tree, "END_TAG");
      const openingName = startTag && childToken(startTag, "NAME")?.text;
      const closingName = endTag && childToken(endTag, "NAME")?.text;
      if (!openingName || !closingName) {
        throw new Error("Malformed element in the XML parse tree.");
      }
      if (openingName !== closingName) {
        return `Opening tag <${openingName}> does not match closing tag </${closingName}>.`;
      }
      tagName = openingName;
      const seen = new Set<string>();
      for (const [name] of attributeEntries(startTag)) {
        if (seen.has(name)) {
          return `Duplicate attribute "${name}" on <${tagName}>.`;
        }
        seen.add(name);
      }
    }
  }

  for (const child of childTrees(tree)) {
    const error = findSemanticError(child);
    if (error) return error;
  }
  return undefined;
}

function parseAttributes(tree: ParseTree): Record<string, string> | undefined {
  const entries = attributeEntries(tree);
  if (entries.length === 0) return undefined;
  const attributes: Record<string, string> = {};
  for (const [name, value] of entries) {
    // Define data properties explicitly so names such as "__proto__" cannot
    // mutate the prototype of the returned object.
    Object.defineProperty(attributes, name, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return attributes;
}

function buildContentItem(tree: ParseTree): XmlTreeNode {
  const child = tree.children[0];
  if (!child) {
    throw new Error("Missing XML content item.");
  }
  if (isParseTree(child)) {
    if (child.type !== "ELEMENT") {
      throw new Error(`Unexpected XML content node ${child.type}.`);
    }
    return buildElement(child);
  }
  if (child.type === "TEXT") {
    return { name: "text", value: decodeReferences(child.text) };
  }
  if (child.type === "COMMENT") {
    return { name: "comment", value: child.text.slice(4, -3) };
  }
  throw new Error(`Unexpected XML content token ${child.type}.`);
}

function buildContent(tree: ParseTree): XmlTreeNode[] {
  // The left-recursive CONTENT rules encode a sequence as one item or an
  // earlier sequence followed by an item; rebuild it in source order.
  if (tree.ruleId === "content-one") {
    const item = childTree(tree, "CONTENT_ITEM");
    return item ? [buildContentItem(item)] : [];
  }
  const content = childTrees(tree).find((child) => child.type === "CONTENT");
  const item = childTree(tree, "CONTENT_ITEM");
  if (!content || !item) {
    throw new Error("Malformed XML content sequence.");
  }
  return [...buildContent(content), buildContentItem(item)];
}

function buildElement(tree: ParseTree): XmlTreeNode {
  let name: string | undefined;
  let attributes: Record<string, string> | undefined;
  let content: XmlTreeNode[] = [];
  if (
    tree.ruleId === "self-closing-element" ||
    tree.ruleId === "self-closing-element-with-attributes"
  ) {
    name = childToken(tree, "NAME")?.text;
    attributes = parseAttributes(tree);
  } else {
    const startTag = childTree(tree, "START_TAG");
    name = startTag && childToken(startTag, "NAME")?.text;
    attributes = startTag && parseAttributes(startTag);
    const contentTree = childTree(tree, "CONTENT");
    if (contentTree) {
      content = buildContent(contentTree);
    }
  }
  if (!name) {
    throw new Error("The XML element has no name.");
  }
  return {
    name,
    ...(attributes ? { attributes } : {}),
    ...(content.length ? { children: content } : {}),
  };
}

function firstDescendant(tree: ParseTree, type: string): ParseTree | undefined {
  if (tree.type === type) return tree;
  for (const child of childTrees(tree)) {
    const found = firstDescendant(child, type);
    if (found) return found;
  }
  return undefined;
}

export function parseXmlDocument(source: string): XmlParseResult {
  const tokens = scanXmlTokens(source);
  const forest = new ChartParser(xmlRules).parse(tokens, "XML_DOCUMENT");
  // The chart may retain structurally valid but semantically invalid trees.
  // Try a bounded number until tag-name and duplicate-attribute checks pass.
  const enumeration = enumerateParses(forest.root, 256);
  let semanticError: string | undefined;
  const tree = enumeration.parses.find((candidate) => {
    semanticError = findSemanticError(candidate);
    return semanticError === undefined;
  });
  if (!tree) {
    if (enumeration.truncated) {
      throw new SyntaxError(
        "The XML structure is too ambiguous to validate within the demo's parse limit.",
      );
    }
    throw new SyntaxError(semanticError ?? "No well-formed XML structure was found.");
  }
  const root = firstDescendant(tree, "ELEMENT");
  if (!root) {
    throw new Error("The XML document parse has no root element.");
  }
  return { forest, tree: buildElement(root) };
}
