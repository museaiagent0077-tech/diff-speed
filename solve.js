// A faster drop-in for makefun-diff 1.0.0, written from scratch in this file.
// It returns exactly makefun-diff's patch for every input: the same line
// splitting, the same common prefix/suffix trim, Myers's greedy search with
// make.fun's tie-break (when a deletion and an insertion reach the same point
// the deletion wins), and the same patch format with the same hunks.
//
// What is faster is the machinery, never the rule:
//   - every line is interned once to a small integer id (one shared map for
//     both texts), so the whole search compares integers, never strings;
//   - the search keeps its diagonals in Int32Array V-arrays and a trace of
//     one array per edit depth, and backtracks once at the end, instead of
//     building a linked list of path objects on every step;
//   - tokenizing never builds line strings: the split parts are the lines,
//     and a line's trailing newline is its index, not a new string.
// The entrypoint main.ts (the house driver, kept) imports run() from here.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** No path on a diagonal: oldPos is never below -1 for a live path. */
const DEAD = -2;

/**
 * The trace of V-arrays, kept flat and reused across cases: trace[d] starts
 * at offset d * d and holds 2d + 1 entries (diagonal k at d * d + k + d).
 * One buffer, grown lazily as the search deepens, so no per-depth allocation
 * and no zeroing beyond the first fill; every entry the search reads was
 * written by it.
 */
let traceBuf = new Int32Array(1);
let traceCap = 0; // deepest d the buffer holds
function traceFor(d) {
  if (d > traceCap) {
    let cap = traceCap === 0 ? 1024 : traceCap;
    while (cap < d) cap *= 2;
    const next = new Int32Array((cap + 1) * (cap + 1));
    next.set(traceBuf.subarray(0, (traceCap + 1) * (traceCap + 1)));
    traceBuf = next;
    traceCap = cap;
  }
  return traceBuf;
}

/**
 * Myers's greedy search over the interned middle slices a[0..n) and b[0..m),
 * returning the edit runs [{ kind, count }] in order, exactly as makefun-diff
 * would. The forward pass stores one V-array per edit depth; the backtrack
 * replays the same candidate choice (deletion when it reaches at least as far
 * into the old text as the insertion) at every step, so the path it rebuilds
 * is the first path the forward search found.
 */
function editRuns(a, n, b, m) {
  const max = n + m;
  // trace[d] is the V-array after d edits: trace[d][k + d] is the oldPos
  // (last old line consumed, -1 for none) of the furthest path on diagonal k.
  let V = traceFor(0);

  // d = 0: one path on diagonal 0, then its snake over the common lines.
  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x++;
  V[0] = x - 1;
  if (x >= n && x >= m) return [];

  let foundD = -1;
  let foundK = 0;
  for (let d = 1; d <= max; d++) {
    if (d > traceCap) V = traceFor(d);
    const base = d * d;
    const prev = (d - 1) * (d - 1);
    // The insertion source at diagonal k (V[d-1][k+1]) is the deletion source
    // at diagonal k + 2, so carry it forward instead of reading it twice.
    let carry = DEAD;
    for (let k = -d; k <= d; k += 2) {
      const ki = base + k + d;
      let insXp = DEAD;
      if (k < d) insXp = V[prev + k + d];
      const delXp = carry;
      carry = insXp;
      let byDel = DEAD;
      let byIns = DEAD;
      if (delXp !== DEAD && delXp + 1 < n) byDel = delXp + 1;
      if (insXp !== DEAD && insXp - k < m) byIns = insXp;
      if (byDel === DEAD && byIns === DEAD) {
        V[ki] = DEAD;
        continue;
      }
      // make.fun's tie-break: the candidate further into the old text,
      // and the deletion when both reach one point.
      let xx = byDel >= byIns ? byDel : byIns;
      let y = xx - k;
      while (xx + 1 < n && y + 1 < m && a[xx + 1] === b[y + 1]) {
        xx++;
        y++;
      }
      V[ki] = xx;
      if (xx + 1 >= n && y + 1 >= m) {
        foundD = d;
        foundK = k;
        break;
      }
    }
    if (foundD !== -1) break;
  }
  if (foundD === -1) throw new Error('diff-speed: the search ended without reaching both ends');

  // Backtrack from (foundD, foundK), replaying the forward choice at each step.
  const rev = [];
  let k = foundK;
  x = V[foundD * foundD + foundK + foundD];
  for (let d = foundD; d >= 1; d--) {
    const prev = (d - 1) * (d - 1);
    let candDel = DEAD;
    let candIns = DEAD;
    if (k > -d) {
      const xp = V[prev + k + d - 2];
      if (xp !== DEAD && xp + 1 < n) candDel = xp + 1;
    }
    if (k < d) {
      const xp = V[prev + k + d];
      if (xp !== DEAD && xp - k < m) candIns = xp;
    }
    const wasDel = candDel >= candIns;
    const xPre = wasDel ? candDel : candIns;
    const snake = x - xPre;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: wasDel ? DELETE : INSERT, count: 1 });
    if (wasDel) {
      x = V[prev + k + d - 2];
      k = k - 1;
    } else {
      x = V[prev + k + d];
      k = k + 1;
    }
  }
  // The d = 0 snake from the start.
  const x0 = V[0];
  if (x0 + 1 > 0) rev.push({ kind: KEEP, count: x0 + 1 });

  // Reverse, merging consecutive runs of one kind (a snake of length 0
  // between two edits of the same kind leaves them adjacent).
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(out, op, parts, i) {
  if (i < parts.length - 1) out.push(op + parts[i] + '\n');
  else out.push(op + parts[i] + '\n%\n');
}

/** make.fun's own patch of input.old into input.new (the header). */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  // Split each text on '\n'. A line's index i has a trailing newline exactly
  // when i < parts.length - 1; the line count is parts.length - 1 when the
  // text ends in '\n' (its last part is ''), else parts.length. The empty
  // text has no lines.
  const aParts = oldText.split('\n');
  const bParts = newText.split('\n');
  const n = aParts[aParts.length - 1] === '' ? aParts.length - 1 : aParts.length;
  const m = bParts[bParts.length - 1] === '' ? bParts.length - 1 : bParts.length;

  // Intern every line to an integer id: one map of line content to a content
  // id, shared by both texts, and one bit for whether the line ends in '\n'.
  // Two lines share an id exactly when they are the same code units, their
  // newline (or its absence) included.
  const contentIds = new Map();
  let nextContent = 0;
  const aIds = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const content = aParts[i];
    let c = contentIds.get(content);
    if (c === undefined) {
      c = nextContent++;
      contentIds.set(content, c);
    }
    aIds[i] = (c << 1) | (i < aParts.length - 1 ? 0 : 1);
  }
  const bIds = new Int32Array(m);
  for (let j = 0; j < m; j++) {
    const content = bParts[j];
    let c = contentIds.get(content);
    if (c === undefined) {
      c = nextContent++;
      contentIds.set(content, c);
    }
    bIds[j] = (c << 1) | (j < bParts.length - 1 ? 0 : 1);
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(aIds.subarray(prefix, n - suffix), n - prefix - suffix, bIds.subarray(prefix, m - suffix), m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written(out, '=', aParts, at);
      for (let i = 0; i < c.dels; i++) written(out, '-', aParts, c.o + i);
      for (let i = 0; i < c.ins; i++) written(out, '+', bParts, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written(out, '=', aParts, at);
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
