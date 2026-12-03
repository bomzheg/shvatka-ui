export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

export interface DiffGap {
  kind: "gap";
  count: number;
}

export type DiffRow = DiffLine | DiffGap;

// Past this many cells the table would cost more than the diff is worth: the
// middle is then shown as all deleted and all added, which is still correct.
const MAX_CELLS = 4_000_000;

export function diffLines(before: string[], after: string[]): DiffLine[] {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) {
    head++;
  }
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head
    && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail++;
  }
  const a = before.slice(head, before.length - tail);
  const b = after.slice(head, after.length - tail);
  const same = (text: string): DiffLine => ({kind: "same", text});

  return [
    ...before.slice(0, head).map(same),
    ...diffMiddle(a, b),
    ...before.slice(before.length - tail).map(same),
  ];
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) {
    return [
      ...a.map(text => ({kind: "del", text}) as DiffLine),
      ...b.map(text => ({kind: "add", text}) as DiffLine),
    ];
  }
  // lcs[i * (m + 1) + j]: the common subsequence length of a[i..] and b[j..]
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j]
        ? lcs[(i + 1) * width + j + 1] + 1
        : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({kind: "same", text: a[i]});
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      lines.push({kind: "del", text: a[i++]});
    } else {
      lines.push({kind: "add", text: b[j++]});
    }
  }
  while (i < n) lines.push({kind: "del", text: a[i++]});
  while (j < m) lines.push({kind: "add", text: b[j++]});
  return lines;
}

/** Unchanged runs longer than twice the context fold into a gap. */
export function foldUnchanged(lines: DiffLine[], context = 3): DiffRow[] {
  const rows: DiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind !== "same") {
      rows.push(lines[i++]);
      continue;
    }
    let end = i;
    while (end < lines.length && lines[end].kind === "same") {
      end++;
    }
    const keepHead = i === 0 ? 0 : context;
    const keepTail = end === lines.length ? 0 : context;
    if (end - i > keepHead + keepTail) {
      rows.push(...lines.slice(i, i + keepHead));
      rows.push({kind: "gap", count: end - i - keepHead - keepTail});
      rows.push(...lines.slice(end - keepTail, end));
    } else {
      rows.push(...lines.slice(i, end));
    }
    i = end;
  }
  return rows;
}
