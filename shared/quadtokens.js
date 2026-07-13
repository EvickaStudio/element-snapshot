(function (global) {
  "use strict";

  function requireString(text) {
    if (typeof text !== "string") throw new TypeError("text must be a string");
  }

  function countQuadTokens(text) {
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

  function quadTokenize(text) {
    requireString(text);
    const tokens = [];
    let buffer = "";

    function flushBuffer() {
      if (!buffer) return;
      tokens.push(buffer);
      buffer = "";
    }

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

  global.ElementSnapshotTokens = { countQuadTokens, quadTokenize };
  if (typeof module !== "undefined" && module.exports) module.exports = global.ElementSnapshotTokens;
})(typeof globalThis !== "undefined" ? globalThis : this);
