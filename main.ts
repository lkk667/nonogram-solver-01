// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// One program answers a whole set of 10 puzzles in a single run:
//   node main.ts            (reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt)
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the two directories locally.
//
// Method, written from scratch for this entry:
//   1. Exact line analysis. For one row or column, a forward pass counts how
//      many ways the first j blocks fit into the first i cells, and a backward
//      pass counts how many ways the remaining blocks fit into the rest.
//      Combining the two passes tells, for every cell, whether some
//      completion fills it, some completion leaves it empty, or neither
//      (a contradiction). Cells forced one way by every completion are settled.
//   2. Propagation. Settled cells dirty the crossing lines; lines are
//      re-analysed until nothing moves, a contradiction appears, or the
//      grid is complete. A trial seeds only the changed cell's row and
//      column, so a trial only re-checks lines the change can affect.
//   3. Probing. When propagation stalls, every undecided cell is tried both
//      ways on a copy: a value that contradicts is ruled out (and the other
//      trial's deductions are kept wholesale), and cells both trials agree
//      on are set. This repeats until a full pass moves nothing.
//   4. Depth-first search. When probing stalls too, the first undecided cell
//      of the line with the fewest undecided cells is branched on, filled
//      first. A branch that contradicts is discarded; the first full grid wins.
//
// Everything is deterministic: fixed iteration order, no randomness, no
// clock reads, no environment reads except the two directory overrides.
// Effort is capped by counting work (line analyses weighted by line
// length), never by elapsed time, so two runs write identical bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Completions are counted only up to this cap: beyond it a line is just
// "many", which is all the analysis needs to know.
const COUNT_CAP = 512;

// Work budget for the whole set, in line-analysis cells. A single puzzle
// also gets its own smaller cap so one hard puzzle cannot eat the set.
const TOTAL_WORK = 30000000;
const PER_PUZZLE_WORK = 6000000;

const work = { used: 0 };

// ---------------------------------------------------------------- puzzle

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const first = lines[0].trim().split(/\s+/).map(Number);
  const width = first[0];
  const height = first[1];
  const clue = (line) => {
    const t = line.trim();
    return t === '0' ? [] : t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

// ------------------------------------------------------- one line, exactly
//
// Analyse `cells` (length n, values UNKNOWN/FILLED/EMPTY) against `clue`.
// Returns null on contradiction, else { ways, canFill, canEmpty } where
// ways is the capped number of completions and canFill / canEmpty say
// whether some completion fills / empties each cell.
function analyseLine(cells, clue) {
  const n = cells.length;
  const k = clue.length;

  // filledBefore[i] / emptyBefore[i]: counts over cells[0..i).
  const filledBefore = new Int32Array(n + 1);
  const emptyBefore = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    filledBefore[i + 1] = filledBefore[i] + (cells[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (cells[i] === EMPTY ? 1 : 0);
  }
  const hasFilled = (a, b) => filledBefore[b] - filledBefore[a] > 0;
  const hasEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] > 0;

  // fwd[j * (n + 1) + i]: capped ways to place blocks 0..j-1 inside [0, i).
  const stride = n + 1;
  const fwd = new Int32Array((k + 1) * stride);
  for (let i = 0; i <= n; i++) fwd[i] = hasFilled(0, i) ? 0 : 1;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const row = j * stride;
    const prev = (j - 1) * stride;
    for (let i = 1; i <= n; i++) {
      let ways = 0;
      // Cell i-1 left empty: the same j blocks already fit in [0, i-1).
      if (cells[i - 1] !== FILLED) ways += fwd[row + i - 1];
      // Block j-1 ends at i, i.e. occupies [i-len, i).
      const s = i - len;
      if (s >= 0 && !hasEmpty(s, i)) {
        if (j === 1) {
          if (fwd[s] > 0) ways += fwd[s];
        } else if (s >= 1 && cells[s - 1] !== FILLED && fwd[prev + s - 1] > 0) {
          ways += fwd[prev + s - 1];
        }
      }
      fwd[row + i] = ways > COUNT_CAP ? COUNT_CAP : ways;
    }
  }
  const ways = fwd[k * stride + n];
  if (ways === 0) return null;

  // bwd[j * (n + 2) + i]: capped ways to place blocks j..k-1 inside [i, n).
  const stride2 = n + 2;
  const bwd = new Int32Array((k + 1) * stride2);
  for (let i = 0; i <= n; i++) bwd[k * stride2 + i] = hasFilled(i, n) ? 0 : 1;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const row = j * stride2;
    const next = (j + 1) * stride2;
    for (let i = n - 1; i >= 0; i--) {
      let w = 0;
      // Cell i left empty: blocks j.. fit in [i+1, n).
      if (cells[i] !== FILLED) w += bwd[row + i + 1];
      // Block j starts at i, occupies [i, i+len).
      const e = i + len;
      if (e <= n && !hasEmpty(i, e)) {
        if (j === k - 1) {
          if (bwd[k * stride2 + e] > 0) w += bwd[k * stride2 + e];
        } else if (e < n && cells[e] !== FILLED && bwd[next + e + 1] > 0) {
          w += bwd[next + e + 1];
        }
      }
      bwd[row + i] = w > COUNT_CAP ? COUNT_CAP : w;
    }
  }

  const canFill = new Uint8Array(n);
  const canEmpty = new Uint8Array(n);

  // A cell may be empty when j blocks fit before it and the rest after it.
  for (let i = 0; i < n; i++) {
    if (cells[i] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * stride + i] > 0 && bwd[j * stride2 + i + 1] > 0) {
        canEmpty[i] = 1;
        break;
      }
    }
  }
  // A cell may be filled when some block covers it in a fitting placement.
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= n; s++) {
      if (hasEmpty(s, s + len)) continue;
      let left = 0;
      if (j === 0) left = fwd[s];
      else if (s >= 1 && cells[s - 1] !== FILLED) left = fwd[j * stride + s - 1];
      if (left === 0) continue;
      const e = s + len;
      let right = 0;
      if (j === k - 1) right = bwd[k * stride2 + e];
      else if (e < n && cells[e] !== FILLED) right = bwd[(j + 1) * stride2 + e + 1];
      if (right === 0) continue;
      for (let i = s; i < e; i++) canFill[i] = 1;
    }
  }
  for (let i = 0; i < n; i++) {
    if (cells[i] === FILLED) {
      canFill[i] = 1;
      canEmpty[i] = 0;
    } else if (cells[i] === EMPTY) {
      canFill[i] = 0;
      canEmpty[i] = 1;
    } else if (!canFill[i] && !canEmpty[i]) {
      return null;
    }
  }
  return { ways, canFill, canEmpty };
}

// ------------------------------------------------------------- propagation
//
// Settle every cell the lines force, in place. With no seed, every line
// is checked; with a seed cell, only its row and column start dirty, so a
// trial only re-checks lines the change can affect. Returns 'solved',
// 'contradiction', 'stuck', or 'over' (work budget spent).
function propagate(puzzle, grid, budget, seedRow = -1, seedCol = -1) {
  const W = puzzle.width;
  const H = puzzle.height;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  if (seedRow < 0) {
    rowDirty.fill(1);
    colDirty.fill(1);
  } else {
    rowDirty[seedRow] = 1;
    colDirty[seedCol] = 1;
  }
  const rowCells = new Int8Array(W);
  const colCells = new Int8Array(H);
  for (;;) {
    let moved = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowCells[x] = grid[y * W + x];
        if (rowCells[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      work.used += W;
      if (work.used > budget) return 'over';
      const a = analyseLine(rowCells, puzzle.rows[y]);
      if (a === null) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowCells[x] !== UNKNOWN) continue;
        if (a.canFill[x] && !a.canEmpty[x]) {
          grid[y * W + x] = FILLED;
          colDirty[x] = 1;
          moved = true;
        } else if (a.canEmpty[x] && !a.canFill[x]) {
          grid[y * W + x] = EMPTY;
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colCells[y] = grid[y * W + x];
        if (colCells[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      work.used += H;
      if (work.used > budget) return 'over';
      const a = analyseLine(colCells, puzzle.cols[x]);
      if (a === null) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colCells[y] !== UNKNOWN) continue;
        if (a.canFill[y] && !a.canEmpty[y]) {
          grid[y * W + x] = FILLED;
          rowDirty[y] = 1;
          moved = true;
        } else if (a.canEmpty[y] && !a.canFill[y]) {
          grid[y * W + x] = EMPTY;
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return 'stuck';
  }
  return 'solved';
}

// One cell tried one way, on a copy: the copy and its status.
function trial(puzzle, grid, cell, value, budget) {
  const copy = grid.slice();
  copy[cell] = value;
  const W = puzzle.width;
  const status = propagate(puzzle, copy, budget, (cell / W) | 0, cell % W);
  return { grid: copy, status };
}

// ------------------------------------------------------------------ probing
//
// Line solving, then each undecided cell tried filled and empty; a value
// that contradicts is ruled out (the other trial's deductions are kept
// whole), and cells both trials agree on are set. Repeats until a full
// pass moves nothing. Changes `grid` in place.
function probe(puzzle, grid, budget) {
  let status = propagate(puzzle, grid, budget);
  if (status !== 'stuck') return status;
  for (;;) {
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const filled = trial(puzzle, grid, cell, FILLED, budget);
      if (filled.status === 'solved') {
        grid.set(filled.grid);
        return 'solved';
      }
      if (filled.status === 'over') return 'over';
      const empty = trial(puzzle, grid, cell, EMPTY, budget);
      if (empty.status === 'over') return 'over';
      if (empty.status === 'solved' && filled.status === 'contradiction') {
        grid.set(empty.grid);
        return 'solved';
      }
      if (filled.status === 'contradiction' && empty.status === 'contradiction') {
        return 'contradiction';
      }
      let changed = false;
      if (filled.status === 'contradiction') {
        grid.set(empty.grid);
        changed = true;
      } else if (empty.status === 'contradiction') {
        grid.set(filled.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && filled.grid[i] !== UNKNOWN && filled.grid[i] === empty.grid[i]) {
            grid[i] = filled.grid[i];
            changed = true;
          }
        }
        if (changed) {
          const s = propagate(puzzle, grid, budget);
          if (s !== 'stuck') return s;
        }
      }
      if (changed) moved = true;
    }
    if (!moved) return 'stuck';
  }
}

// ------------------------------------------------------------------ search
//
// The branching cell: the first undecided cell of the row or column with
// the fewest undecided cells.
function branchCell(puzzle, grid) {
  const W = puzzle.width;
  const H = puzzle.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

function solvePuzzle(puzzle, budget) {
  const start = new Int8Array(puzzle.width * puzzle.height);
  const stack = [start];
  while (stack.length > 0) {
    const grid = stack.pop();
    const status = probe(puzzle, grid, budget);
    if (status === 'solved') return grid;
    if (status !== 'stuck') continue;
    const cell = branchCell(puzzle, grid);
    if (cell < 0) continue;
    const second = grid.slice();
    second[cell] = EMPTY;
    stack.push(second);
    const firstGrid = grid.slice();
    firstGrid[cell] = FILLED;
    stack.push(firstGrid);
  }
  return null;
}

// --------------------------------------------------------------------- main

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    const puzzle = readPuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
    const budget = Math.min(work.used + PER_PUZZLE_WORK, TOTAL_WORK);
    const solved = solvePuzzle(puzzle, budget);
    const grid = solved ?? new Int8Array(puzzle.width * puzzle.height);
    const lines = [];
    for (let y = 0; y < puzzle.height; y++) {
      let row = '';
      for (let x = 0; x < puzzle.width; x++) {
        row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
      }
      lines.push(row);
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
