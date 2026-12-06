import { tokenizeKeys } from "./key-tokens";

describe("tokenizeKeys", () => {
  it("returns nothing for empty text", () => {
    expect(tokenizeKeys("")).toEqual([]);
  });

  it("splits a latin key into prefix, letters and digits", () => {
    expect(tokenizeKeys("SHABC12")).toEqual([
      { text: "SH", kind: "prefix" },
      { text: "ABC", kind: "latin" },
      { text: "12", kind: "digit" },
    ]);
  });

  it("recognizes the cyrillic prefix and tells look-alike letters apart", () => {
    expect(tokenizeKeys("СХAА")).toEqual([
      { text: "СХ", kind: "prefix" },
      { text: "A", kind: "latin" },
      { text: "А", kind: "cyrillic" },
    ]);
  });

  it("does not take a mixed-alphabet prefix for a prefix", () => {
    expect(tokenizeKeys("SХ1")).toEqual([
      { text: "S", kind: "latin" },
      { text: "Х", kind: "cyrillic" },
      { text: "1", kind: "digit" },
    ]);
  });

  it("finds a prefix at the start of every key only", () => {
    expect(tokenizeKeys("SH1 SHSH, СХ2")).toEqual([
      { text: "SH", kind: "prefix" },
      { text: "1", kind: "digit" },
      { text: " ", kind: "space" },
      { text: "SH", kind: "prefix" },
      { text: "SH", kind: "latin" },
      { text: ", ", kind: "space" },
      { text: "СХ", kind: "prefix" },
      { text: "2", kind: "digit" },
    ]);
  });

  it("keeps any other character and joins back to the input", () => {
    const text = " sh-ключ_9 ";
    const tokens = tokenizeKeys(text);
    expect(tokens.map(t => t.text).join("")).toBe(text);
    expect(tokens.find(t => t.text === "-")?.kind).toBe("other");
    expect(tokens[1]).toEqual({ text: "sh", kind: "prefix" });
  });
});
