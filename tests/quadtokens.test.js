const test = require("node:test");
const assert = require("node:assert/strict");
const { countQuadTokens, quadTokenize } = require("../shared/quadtokens.js");

const examples = [
  ["hello world", ["hell", "o wo", "rld"], 3],
  ["abcd", ["abcd"], 1],
  ["abcde", ["abcd", "e"], 2],
  ["Hallo Erik", ["Hall", "o Er", "ik"], 3],
  ["äöü", ["ä", "ö", "ü"], 3],
  ["hello 😊 world", ["hell", "o ", "😊", " wor", "ld"], 5],
  ["abc\n1234", ["abc", "\n", "1234"], 3],
  ["A\tB", ["A", "\t", "B"], 3]
];

test("quad-token examples match the supplied algorithm", () => {
  for (const [text, tokens, count] of examples) {
    assert.deepEqual(quadTokenize(text), tokens, JSON.stringify(text));
    assert.equal(countQuadTokens(text), count, JSON.stringify(text));
  }
});

test("empty strings contain no tokens", () => {
  assert.deepEqual(quadTokenize(""), []);
  assert.equal(countQuadTokens(""), 0);
});

test("both functions reject non-string values", () => {
  assert.throws(() => countQuadTokens(42), TypeError);
  assert.throws(() => quadTokenize(null), TypeError);
});
