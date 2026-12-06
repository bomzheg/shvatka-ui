/** What a run of characters in a typed key is, for colouring the key input. */
export type KeyTokenKind = "prefix" | "latin" | "cyrillic" | "digit" | "space" | "other";

export interface KeyToken {
  text: string;
  kind: KeyTokenKind;
}

/** Every key starts with SH (latin) or СХ (cyrillic); see KEY_REGEX in
 *  constructor.models.ts. A mixed prefix such as SХ is not one, so it is
 *  coloured as the letters it is made of — which is what makes it visible. */
const PREFIXES = ["SH", "СХ"];
const SEPARATOR = /[\s,;]/;

function charKind(ch: string): KeyTokenKind {
  if (SEPARATOR.test(ch)) return "space";
  if (/[0-9]/.test(ch)) return "digit";
  if (/[A-Za-z]/.test(ch)) return "latin";
  if (/[А-Яа-яЁё]/.test(ch)) return "cyrillic";
  return "other";
}

/** Splits the text of a key input into runs of one kind. A key is a word
 *  between separators (spaces, commas, semicolons, as parseKeys reads them);
 *  the prefix of each word is a run of its own. Joining the texts gives back
 *  the input unchanged. */
export function tokenizeKeys(text: string): KeyToken[] {
  const tokens: KeyToken[] = [];
  const push = (chunk: string, kind: KeyTokenKind) => {
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind && kind !== "prefix") {
      last.text += chunk;
    } else {
      tokens.push({ text: chunk, kind });
    }
  };
  let i = 0;
  let wordStart = true;
  while (i < text.length) {
    if (wordStart) {
      const head = text.slice(i, i + 2);
      if (PREFIXES.includes(head.toUpperCase())) {
        push(head, "prefix");
        i += 2;
        wordStart = false;
        continue;
      }
    }
    const ch = text[i];
    const kind = charKind(ch);
    push(ch, kind);
    wordStart = kind === "space";
    i += 1;
  }
  return tokens;
}
