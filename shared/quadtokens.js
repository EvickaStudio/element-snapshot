(function (global) {
  "use strict";

  const requireString = (text) => {
    if (typeof text !== "string") throw new TypeError("text must be a string");
  };

  /**
   * Estimates token count ("quad tokens") in a text.
   * 4 printable ASCII characters count as one token.
   * Any other character (non-ASCII or control) counts
   * as one token per character.
   * @param {string} text - Input text to count.
   * @returns {number} Total number of quad tokens.
   * @throws {TypeError} If `text` is not a string.
   */
  const countQuadTokens = (text) => {
    requireString(text);
    let tokens = 0;
    let asciiRun = 0;

    for (const character of text) {
      const code = character.codePointAt(0);
      if (code >= 0x20 && code <= 0x7e) {
        asciiRun += 1;
        if (asciiRun === 4) {
          tokens += 1;
          asciiRun = 0;
        }
      } else {
        if (asciiRun) {
          tokens += 1;
          asciiRun = 0;
        }
        tokens += 1;
      }
    }

    if (asciiRun) tokens += 1;
    return tokens;
  }

  /**
   * Splits text into quad tokens: runs of up to 4 printable ASCII
   * characters (0x20-0x7e) become one token each, and any other
   * character (non-ASCII or control) becomes its own token.
   * @param {string} text - Input text to tokenize.
   * @returns {string[]} Array of tokens in original order.
   * @throws {TypeError} If `text` is not a string.
   */
  const quadTokenize = (text) => {
    requireString(text);
    const tokens = [];
    let buffer = "";

    const flushBuffer = () => {
      if (!buffer) return;
      tokens.push(buffer);
      buffer = "";
    };

    for (const character of text) {
      const code = character.codePointAt(0);
      if (code >= 0x20 && code <= 0x7e) {
        buffer += character;
        if (buffer.length === 4) flushBuffer();
      } else {
        flushBuffer();
        tokens.push(character);
      }
    }

    flushBuffer();
    return tokens;
  }

  /**
   * Quad-tokenization utilities for Element Snapshot.
   * Exposes {@link countQuadTokens} and {@link quadTokenize}.
   */
  global.ElementSnapshotTokens = { countQuadTokens, quadTokenize };
  if (typeof module !== "undefined" && module.exports)
    module.exports = global.ElementSnapshotTokens;
})(typeof globalThis !== "undefined" ? globalThis : this);
