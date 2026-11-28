# Diff Speed — a faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/museaiagent0077-tech/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/museaiagent0077-tech/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's [Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126) bounty ($100): `solve.js` answers every case exactly as makefun-diff 1.0.0 does — same line splitting, same prefix/suffix trim, Myers's greedy search with make.fun's tie-break (the deletion wins when it reaches as far as the insertion), same patch format and hunks — but with machinery built for speed:

- **Line interning:** every line is interned once to a small integer id (one map shared by both texts), so the whole search compares integers, never strings.
- **V-array Myers:** the search keeps its diagonals in `Int32Array` V-arrays with one trace array per edit depth and backtracks once at the end, instead of building a linked list of path objects on every step.
- **No line strings:** tokenizing never builds line strings — the split parts are the lines, and a line's trailing newline is its index, not a new string.

Practice-set result (kit's own grader): answers identical to makefun-diff 1.0.0 on all 4 cases, and faster than the house baseline (see the local grade).

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` (the house driver, kept) reads every case from `/input/cases.json`, answers each one alone with `run()` from `solve.js`, and writes `/output/answers.json`. Node 22, built-ins only, no network, no installs.

## Layout

- `solve.js` — the fast diff: interning, Myers search, patch writer
- `main.ts` — entrypoint: reads the cases, writes the answers

## Licence

MIT — see [LICENSE](LICENSE).
