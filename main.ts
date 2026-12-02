// Nonogram solver — written from scratch in this session for the make.fun
// "Build the best nonogram solver, 2 December 2026" bounty.
// No code copied from any existing solver. The design is the standard
// textbook approach, implemented here independently:
//   1. exact line solving by forward/backward placement DP;
//   2. constraint propagation over dirty lines only, to a fixed point;
//   3. full probing (try every unknown cell both ways);
//   4. depth-first search that probes at every node and branches on the
//      first unknown cell of the most constrained line.
// Determinism: every limit is a count of line solves, never the wall
// clock. The program never reads the clock, so two runs write identical
// bytes. A valid all-empty solution.txt is written for every puzzle
// before solving starts, so every instance is always answered.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- parsing
export function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// ------------------------------------------------------------ line solving
// For one line, pref[j][i] is true when the first j blocks can be placed
// inside the first i cells; suff[j][i] is true when blocks j..k-1 can be
// placed at or after cell i. Both are computed from the known cells only.
//
// A cell can be filled when some block covers it in a placement that is
// feasible on both sides; it can be empty when the blocks split around it
// feasibly. A cell that can be neither means contradiction; a cell that
// can be only one way is forced.
export function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  // pref[j][i], j = 0..k, i = 0..L
  const pref = Array.from({ length: k + 1 }, () => new Uint8Array(L + 1));
  // suff[j][i], j = 0..k, i = 0..L
  const suff = Array.from({ length: k + 1 }, () => new Uint8Array(L + 1));

  // pref[0][i]: no filled cell in [0, i).
  for (let i = 0; i <= L; i++) {
    pref[0][i] = i === 0 ? 1 : (pref[0][i - 1] && line[i - 1] !== FILLED ? 1 : 0);
  }
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 0; i <= L; i++) {
      let ok = 0;
      // Cell i-1 left empty: first j blocks fit in [0, i-1).
      if (i > 0 && line[i - 1] !== FILLED && pref[j][i - 1]) ok = 1;
      // Block j-1 ends exactly at i (occupies [i-len, i)).
      const s = i - len;
      if (!ok && s >= 0) {
        let clear = 1;
        for (let c = s; c < i; c++) if (line[c] === EMPTY) { clear = 0; break; }
        if (clear) {
          if (j === 1) {
            if (pref[0][s]) ok = 1;
          } else if (s >= 1 && line[s - 1] !== FILLED && pref[j - 1][s - 1]) {
            ok = 1;
          }
        }
      }
      pref[j][i] = ok;
    }
  }
  if (!pref[k][L]) return false;

  // suff[k][i]: no filled cell in [i, L).
  for (let i = L; i >= 0; i--) {
    suff[k][i] = i === L ? 1 : (suff[k][i + 1] && line[i] !== FILLED ? 1 : 0);
  }
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L; i >= 0; i--) {
      let ok = 0;
      // Cell i left empty: blocks j.. fit at or after i+1.
      if (i < L && line[i] !== FILLED && suff[j][i + 1]) ok = 1;
      // Block j starts exactly at i (occupies [i, i+len)).
      if (!ok) {
        const e = i + len;
        if (e <= L) {
          let clear = 1;
          for (let c = i; c < e; c++) if (line[c] === EMPTY) { clear = 0; break; }
          if (clear) {
            if (j === k - 1) {
              if (suff[k][e]) ok = 1;
            } else if (e < L && line[e] !== FILLED && suff[j + 1][e + 1]) {
              ok = 1;
            }
          }
        }
      }
      suff[j][i] = ok;
    }
  }

  for (let x = 0; x < L; x++) {
    if (line[x] !== UNKNOWN) { out[x] = line[x]; continue; }
    let canFill = false;
    for (let j = 0; j < k && !canFill; j++) {
      const len = clue[j];
      for (let s = x - len + 1; s <= x; s++) {
        if (s < 0 || s + len > L) continue;
        let clear = 1;
        for (let c = s; c < s + len; c++) if (line[c] === EMPTY) { clear = 0; break; }
        if (!clear) continue;
        const left = j === 0 ? !!pref[0][s]
          : (s >= 1 && line[s - 1] !== FILLED && !!pref[j][s - 1]);
        if (!left) continue;
        const e = s + len;
        const right = j === k - 1 ? !!suff[k][e]
          : (e < L && line[e] !== FILLED && !!suff[j + 1][e + 1]);
        if (right) { canFill = true; break; }
      }
    }
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (pref[j][x] && suff[j][x + 1]) { canEmpty = true; break; }
    }
    if (!canFill && !canEmpty) return false;
    out[x] = canFill && !canEmpty ? FILLED : (!canFill && canEmpty ? EMPTY : UNKNOWN);
  }
  return true;
}

// ------------------------------------------------------------ propagation
// Apply line deductions to a fixed point, mutating grid in place.
// With seedRow/seedCol >= 0 only that row and column start dirty (a
// single-cell trial); otherwise every line starts dirty.
// Returns 'solved' | 'stuck' | 'contradiction'. work.n counts line solves.
export function propagate(puzzle, grid, work, seedRow = -1, seedCol = -1) {
  const W = puzzle.width, H = puzzle.height;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  if (seedRow < 0) { rowDirty.fill(1); colDirty.fill(1); }
  else { rowDirty[seedRow] = 1; colDirty[seedCol] = 1; }
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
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

function lineClues(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function sameClue(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function verify(puzzle, grid) {
  const W = puzzle.width, H = puzzle.height;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClues(grid.subarray(y * W, (y + 1) * W)), puzzle.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!sameClue(lineClues(col), puzzle.cols[x])) return false;
  }
  return true;
}

// ----------------------------------------------------------------- probing
// One trial: set one cell, propagate from that cell's lines only.
function trial(puzzle, grid, cell, value, work) {
  const g = grid.slice();
  g[cell] = value;
  const W = puzzle.width;
  const status = propagate(puzzle, g, work, (cell / W) | 0, cell % W);
  return { grid: g, status };
}

// Full probing: propagate, then try every unknown cell both ways. A value
// that contradicts is ruled out; cells both trials agree on are kept.
// Stops early when the work budget is spent.
function probe(puzzle, grid, work, workBudget) {
  let status = propagate(puzzle, grid, work);
  if (status !== 'stuck' || work.n > workBudget) return status;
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
        status = propagate(puzzle, grid, work);
        if (status !== 'stuck') return status;
        moved = true;
      }
    }
  }
  return 'stuck';
}

// ------------------------------------------------------------------ search
// Branch cell: first unknown cell of the line with the fewest unknowns.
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

// -------------------------------------------------------------------- main
if (process.argv[1] && import.meta.url !== pathToFileURL(process.argv[1]).href) {
  /* imported as a module */
} else {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  // Valid placeholder for every puzzle first: every instance is answered
  // even if a later search runs out of budget.
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const empty = Array.from({ length: puzzle.height }, () => '.'.repeat(puzzle.width)).join('\n') + '\n';
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), empty);
  }
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const size = Math.max(puzzle.width, puzzle.height);
    // Deterministic work budgets by tier. The 60-70 tier gets a smaller
    // share: the kit's own reference search does not finish those within
    // a 2,000,000 line-solve budget, so the entry keeps the reliable
    // solves and stays well inside the 60s wall on a slower sandbox.
    const workBudget = size <= 30 ? 200000 : size <= 50 ? 600000 : 50000;
    const { grid, solved, work, branches } = solvePuzzle(puzzle, workBudget);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
    // eslint-disable-next-line no-console
    console.log(`${id} ${puzzle.width}x${puzzle.height} solved=${solved} work=${work} branches=${branches}`);
  }
}
