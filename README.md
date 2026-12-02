# Nonogram solver — make.fun entry

Entry for **Build the best nonogram solver, 2 December 2026**
(https://make.fun/bounty/nonogram-solver-01-run-20261202): one program that
solves 10 drawn nonogram puzzles in a single run of at most 60 seconds.

## How it works

Original code, written from scratch for this bounty (no solver code copied
from any existing project):

- **Exact line solving** — forward/backward placement DP per row/column:
  every placement of a line's blocks consistent with the known cells is
  weighed, and cells every placement agrees on are fixed. Verified against
  brute-force placement enumeration on 3,000 random small lines: 0 failures.
- **Propagation** — line deductions are applied to a fixed point, tracking
  only dirty lines so each trial is cheap.
- **Probing** — every unknown cell is tried both ways; a value that
  contradicts is ruled out, and cells both trials agree on are kept.
- **Search** — depth-first search that probes at every node and branches on
  the first unknown cell of the most constrained line.

Limits are deterministic work budgets (line solves counted, never the
clock — the program never reads the clock), so two executions write the
same bytes. A valid (all-empty) `solution.txt` is written for every puzzle
before solving starts, so every instance is always answered even if a run
runs out of budget.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22+, no dependencies, no network. `main.ts` is plain JavaScript in a
`.ts` file (erasable syntax only), run as `node /bot/main.ts` by the grader.

## Practice-set results (kit practice set, measured locally)

| puzzle | size | result |
| ------ | ---- | ------ |
| i001–i004 | 17–30 | solved |
| i005 | 44×43 | solved |
| i006 | 49×40 | solved |
| i007–i010 | 60–70 | not solved within budget (partial grid written) |

**Score: 600,000 / 1,000,000** (6 of 10 puzzles solved, all 10 answered),
vs the house baseline line-guess 1.0.0 at **200,000** (2 of 10). Total
runtime ≈ 14s of the 60s wall budget; two full runs produce byte-identical
outputs. The 60–70 puzzles are the hard tier: even the kit's own reference
search does not finish them within a 2,000,000 line-solve budget, so the
entry spends a bounded share of the budget on them and keeps the six
reliable solves.
