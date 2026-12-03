[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/lkk667/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/lkk667/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# nonogram-solver-01 entry

A nonogram solver in a single `main.ts` (Node 22, no dependencies), written
from scratch for [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202)'s
"Build the best nonogram solver, 2 December 2026" bounty. It answers all 10
puzzles of a set in one run:

```
node main.ts            # reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt
```

## Method

1. **Exact line analysis.** For one row or column, a forward pass counts how
   many ways the first blocks fit into the first cells, and a backward pass
   counts how many ways the remaining blocks fit into the rest. Combining
   them tells, for every cell, whether some completion fills it, some
   completion leaves it empty, or neither (a contradiction). Cells forced
   one way by every completion are settled.
2. **Propagation.** Settled cells dirty the crossing lines; lines are
   re-analysed until nothing moves. A trial seeds only the changed cell's
   row and column, so it only re-checks lines the change can affect.
3. **Probing.** When propagation stalls, every undecided cell is tried both
   ways on a copy: a value that contradicts is ruled out (and the other
   trial's deductions are kept wholesale), and cells both trials agree on
   are set. This repeats until a full pass moves nothing.
4. **Depth-first search.** When probing stalls too, the first undecided cell
   of the line with the fewest undecided cells is branched on, filled
   first. A branch that contradicts is discarded; the first full grid wins.

Everything is deterministic: fixed iteration order, no randomness, no clock
reads. Effort is capped by counting work (line analyses weighted by line
length), never by elapsed time, so two runs write identical bytes.

## Practice result

On the kit's practice set: **6 of 10 solved, score 600,000** (house
baseline line-guess 1.0.0 scores 200,000). The four unsolved puzzles are the
60–70-a-side ones, where line solving alone settles almost nothing
(4,024 of 4,026 cells undecided after line solving) and probing finds no
contradiction; they burn their work budget without reaching a solution.
Total wall for the set is about 20 seconds locally, inside the 60-second
budget.
