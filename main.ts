// Nonogram solver, written from scratch for the make.fun nonogram-solver-01
// bounty (Build the best nonogram solver, 2 December 2026). No code is copied
// from any existing solver: the line solver, propagation, probing and search
// below were written for this entry from the standard textbook ideas
// (placement DP per line, constraint propagation, trial-and-error probing,
// depth-first search).
// bounty. Exact line solving by forward/backward placement DP, propagation to
// a fixed point over dirty lines only, full probing (every unknown cell tried
// both ways; a contradicting value is ruled out, cells both trials agree on
// are kept), and depth-first search that probes at every node and branches on
// the first unknown cell of the most constrained line. Deterministic: search
// limits count line solves, never the clock (the clock is only a last-resort
// guard that should never fire).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const COUNT_CAP = 100000;

// Scratch tables for one line, reused across calls (calls are sequential).
const S = {
  emptyPref: new Int32Array(81),
  filledPref: new Int32Array(81),
  pref: new Uint8Array(41 * 81),
  suff: new Uint8Array(41 * 82),
  countPref: new Int32Array(41 * 81),
};
// Reused propagation buffers (max line 70).
const P = {
  rowDirty: new Uint8Array(80),
  colDirty: new Uint8Array(80),
  rowBuf: new Int8Array(80),
  rowOut: new Int8Array(80),
  colBuf: new Int8Array(80),
  colOut: new Int8Array(80),
};

export function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width, height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// Build pref/suff feasibility tables and a capped placement count for one line.
// pref[j][i]: first j blocks fit in [0, i). suff[j][i]: blocks j.. fit in [i, L).
export function buildTables(line, clue) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const { emptyPref, filledPref, pref, suff, countPref } = S;
  emptyPref[0] = 0; filledPref[0] = 0;
  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  for (let i = 0; i <= L; i++) {
    pref[i] = noFilled(0, i) ? 1 : 0;
    countPref[i] = noFilled(0, i) ? 1 : 0;
    suff[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  }
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 0; i <= L; i++) {
      let ok = 0;
      let cnt = 0;
      if (i > 0 && line[i - 1] !== FILLED && pref[base + i - 1]) { ok = 1; cnt += countPref[base + i - 1]; }
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) {
          if (pref[s]) { ok = 1; cnt += countPref[s]; }
        } else if (s >= 1 && line[s - 1] !== FILLED && pref[prev + s - 1]) {
          ok = 1; cnt += countPref[prev + s - 1];
        }
      }
      pref[base + i] = ok;
      countPref[base + i] = cnt > COUNT_CAP ? COUNT_CAP : cnt;
    }
  }
  if (!pref[k * W1 + L]) return 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L; i >= 0; i--) {
      let ok = 0;
      if (i < L && line[i] !== FILLED && suff[base + i + 1]) ok = 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = suff[k * W2 + e] ? 1 : 0;
          else if (e < L && line[e] !== FILLED && suff[next + e + 1]) ok = 1;
        }
      }
      suff[base + i] = ok;
    }
  }
  return countPref[k * W1 + L];
}

// Deduce forced cells of one line from the tables built by buildTables.
function deduceLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const { emptyPref, pref, suff } = S;
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  for (let c = 0; c < L; c++) {
    if (line[c] !== UNKNOWN) { out[c] = line[c]; continue; }
    let canFill = false;
    for (let j = 0; j < k && !canFill; j++) {
      const len = clue[j];
      for (let s = c - len + 1; s <= c; s++) {
        if (s < 0 || s + len > L) continue;
        if (!noEmpty(s, s + len)) continue;
        const left = j === 0 ? !!pref[s] : (s >= 1 && line[s - 1] !== FILLED && !!pref[j * W1 + s - 1]);
        if (!left) continue;
        const right = j === k - 1 ? !!suff[k * W2 + s + len]
          : (s + len < L && line[s + len] !== FILLED && !!suff[(j + 1) * W2 + s + len + 1]);
        if (right) { canFill = true; break; }
      }
    }
    let canEmpty = false;
    if (line[c] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (pref[j * W1 + c] && suff[j * W2 + c + 1]) { canEmpty = true; break; }
      }
    }
    if (!canFill && !canEmpty) return false;
    out[c] = canFill && !canEmpty ? FILLED : (!canFill && canEmpty ? EMPTY : UNKNOWN);
  }
  return true;
}

export function solveLine(line, clue, out) {
  if (buildTables(line, clue) === 0) return false;
  return deduceLine(line, clue, out);
}

// Propagate line deductions to a fixed point, mutating grid in place.
// seedRow/seedCol >= 0: only those lines start dirty (a single-cell change);
// otherwise every line starts dirty. Returns 'solved' | 'stuck' | 'contradiction'.
export function propagate(puzzle, grid, work, seedRow = -1, seedCol = -1) {
  const W = puzzle.width, H = puzzle.height;
  const { rowDirty, colDirty, rowBuf, rowOut, colBuf, colOut } = P;
  rowDirty.fill(0, 0, H); colDirty.fill(0, 0, W);
  if (seedRow < 0) { rowDirty.fill(1, 0, H); colDirty.fill(1, 0, W); }
  else { rowDirty[seedRow] = 1; colDirty[seedCol] = 1; }
  for (;;) {
    let changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) { rowBuf[x] = grid[y * W + x]; if (rowBuf[x] === UNKNOWN) unknown++; }
      if (!unknown) continue;
      work.n++;
      if (!solveLine(rowBuf.subarray(0, W), puzzle.rows[y], rowOut.subarray(0, W))) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; colDirty[x] = 1; changed = true; }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) { colBuf[y] = grid[y * W + x]; if (colBuf[y] === UNKNOWN) unknown++; }
      if (!unknown) continue;
      work.n++;
      if (!solveLine(colBuf.subarray(0, H), puzzle.cols[x], colOut.subarray(0, H))) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; rowDirty[y] = 1; changed = true; }
      }
    }
    if (!changed) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

function verify(puzzle, grid) {
  const W = puzzle.width, H = puzzle.height;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const clueOf = (cells) => {
    const out = []; let run = 0;
    for (const c of cells) { if (c === FILLED) run++; else if (run > 0) { out.push(run); run = 0; } }
    if (run > 0) out.push(run);
    return out;
  };
  for (let y = 0; y < H; y++) if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), puzzle.rows[y])) return false;
  for (let x = 0; x < W; x++) {
    const col = []; for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(clueOf(col), puzzle.cols[x])) return false;
  }
  return true;
}

// One trial: set one cell, propagate from that cell's lines only.
function trial(puzzle, grid, cell, value, work) {
  const g = grid.slice();
  g[cell] = value;
  const W = puzzle.width;
  const r = propagate(puzzle, g, work, (cell / W) | 0, cell % W);
  return { grid: g, status: r };
}

// Full probing: line solving, then every unknown cell tried both ways.
// A value that contradicts is ruled out; cells both trials agree on are kept.
// Returns 'solved' | 'stuck' | 'contradiction'. Stops early when the work
// budget is spent (then the caller branches or gives up).
function probe(puzzle, grid, work, workBudget) {
  let r = propagate(puzzle, grid, work);
  if (r !== 'stuck' || work.n > workBudget) return r;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work.n > workBudget) return 'stuck';
      const a = trial(puzzle, grid, cell, FILLED, work);
      if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
      const b = trial(puzzle, grid, cell, EMPTY, work);
      if (b.status === 'solved') { grid.set(b.grid); return 'solved'; }
      if (work.n > workBudget) return 'stuck';
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') { grid.set(b.grid); moved = true; continue; }
      if (b.status === 'contradiction') { grid.set(a.grid); moved = true; continue; }
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
          grid[i] = a.grid[i]; changed = true;
        }
      }
      if (changed) {
        r = propagate(puzzle, grid, work);
        if (r !== 'stuck') return r;
        moved = true;
      }
    }
  }
  return 'stuck';
}

// Branch cell: first unknown cell of the line with the fewest unknown cells.
function branchCell(puzzle, grid) {
  const W = puzzle.width, H = puzzle.height;
  let best = -1, bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0, first = -1;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0, first = -1;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

function search(puzzle, grid, ctx) {
  const status = probe(puzzle, grid, ctx.work, ctx.workBudget);
  if (status === 'contradiction') return null;
  if (status === 'solved') return grid;
  if (ctx.work.n > ctx.workBudget) return null;
  const cell = branchCell(puzzle, grid);
  if (cell < 0) return null;
  ctx.branches++;
  if (ctx.branches > ctx.branchBudget) return null;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const sol = search(puzzle, g, ctx);
    if (sol) return sol;
    if (ctx.work.n > ctx.workBudget) return null;
  }
  return null;
}

function solvePuzzle(puzzle, workBudget) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const ctx = { work: { n: 0 }, workBudget, branches: 0, branchBudget: 20000 };
  const sol = search(puzzle, grid, ctx);
  return { grid: sol || grid, solved: !!sol, work: ctx.work.n, branches: ctx.branches };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ---------- main ----------
if (process.argv[1] && import.meta.url !== pathToFileURL(process.argv[1]).href) {
  /* imported as a module */
} else {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const started = Date.now();
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const empty = Array.from({ length: puzzle.height }, () => '.'.repeat(puzzle.width)).join('\n') + '\n';
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), empty);
  }
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const size = Math.max(puzzle.width, puzzle.height);
    const workBudget = size <= 30 ? 200000 : size <= 50 ? 600000 : 200000;
    const t0 = Date.now();
    // Last-resort guard only: search limits are work budgets (deterministic);
    // the clock only stops new searches once 50s have passed.
    const budget = Date.now() - started > 50000 ? 0 : workBudget;
    const { grid, solved, work, branches } = solvePuzzle(puzzle, budget);
    const ms = Date.now() - t0;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
    // eslint-disable-next-line no-console
    console.log(`${id} ${puzzle.width}x${puzzle.height} solved=${solved} work=${work} branches=${branches} ms=${ms} total=${Date.now() - started}`);
  }
}
