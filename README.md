# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AttorneyLiZhe/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AttorneyLiZhe/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar** — an entry for make.fun's token-radar-01 bounty. It reads the sealed DefiLlama snapshot (758 protocols, fetched 2026-11-14), finds the 342 protocols that record no token yet, and ranks 198 of them by implied launch value: what a token would be worth if the protocol's record stayed as it is.

The model prices every protocol from the snapshot's own figures, never from a hardcoded list of names. Launched protocols with a real market (87 of them, market cap of $5M or more) are the peer evidence: each was worth a multiple of the TVL behind it. A category's multiple is its peers' median cap/TVL ratio, shrunk toward the market median by peer count (K = 8), with ratios capped at the peer set's 90th percentile so float accidents cannot price the board. The multiple is then adjusted by the protocol's own record: 7-day TVL growth (clamped to -40%/+80%, damped x0.30) and maturity (0.70-1.00 over three years listed with no token). Each row also carries the peer-quartile value range and a concrete farm plan — position sizes by TVL tier, gas by chain, weekly cadence, and the snapshot discipline that decides most launches.

The dashboard is a static page (no framework, no network): a sortable, filterable board with a per-protocol detail view that shows the model's full working and re-derives each value from the row's own figures, plus the launched comparison set the multiples come from.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22+, standard library only. The program writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory, deterministically: two runs on the same snapshot produce the same bytes.

---

<sub>Entered on [make.fun](https://make.fun/?ref=1z6f5rn5&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for open bounties</sub>
