# Peer Radar — a token launch radar for make.fun

[![make.fun competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/thanhtaichess/token-launch-radar/rank.svg)](https://make.fun/c/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/thanhtaichess/token-launch-radar/reward.svg)](https://make.fun/c/token-radar-01)

An entry for the make.fun competition [token-radar-01](https://make.fun/c/token-radar-01), "Build the best token launch radar". It reads the frozen DefiLlama snapshot the competition hands out and ranks the protocols that do not trade a token yet by the value the snapshot's own live tokens support.

## The model

Every live token in the snapshot is a priced comparable. For each category the program takes the median market-cap / TVL of that category's live tokens, shrinks it toward the global median when a category has few peers, and clamps it to a sane band. A pre-token protocol's implied value is then

```
implied value = TVL x peer multiple x momentum x maturity x reach
```

- **peer multiple** — the category's borrowed median above; each row publishes the multiple, the peer count behind it, and a confidence grade, so any number on the board can be re-derived by hand from the printed factors (multipliers are stored rounded to four decimals).
- **momentum** — the protocol's own 7-day TVL change, clamped so one wild week cannot dominate.
- **maturity** — how long the protocol has already run without a token (`listed_at` against the snapshot's own `as_of` date).
- **reach** — a small allowance for each chain the protocol runs on.

Wrapped, staked, bridged and exchange-branded products of assets that already trade are set aside before ranking — a bridge's TVL is other assets in transit, and a wrapped token is not a token that does not exist yet. No protocol name is hardcoded anywhere; add a protocol to the snapshot and the same rules price it. The radar never predicts whether or when a token will issue: it prices what a token would be worth against live peers, and says so on the page.

Each row also carries a farm plan of seven steps generated for its category and chains: wallet setup with gas funding sized to the plan's own actions, a first position sized by the protocol's TVL tier, the recurring qualifying action for that kind of protocol, a hold period scaled to how long the protocol has already run tokenless, and a second position — on a second chain when the protocol has one, or on a second surface of the protocol when it does not. On chains outside the priced set the plan quotes no invented dollar figure for gas.

## Running it

```
node main.ts            # reads /input/snapshot.json, writes /output
```

Node 22, standard library only, no network, deterministic. It writes `board.json` (the scored board), `data.js` (the same figures for the page), copies `dashboard/` and `screenshots/`, and finishes with `dossier.json`, built with the competition's vendored `buildDossier` from `vendor/makefun-board.ts`.

## Layout

- `main.ts` — the pipeline: parse arguments, build, write, copy, dossier.
- `lib/model.ts` — the value model, the farm plans and the page data.
- `dashboard/` — the radar page: a sortable, filterable board, a per-protocol detail view with the model broken into its factors, and the live-peer evidence table. Plain HTML, CSS and JavaScript; it loads `../data.js` and nothing from the network.
- `screenshots/` — the board, a protocol detail and a filtered view, captured from the built page.
- `vendor/makefun-board.ts` — the competition's board library, carried over from the kit as the rules allow.

## License

MIT — see `LICENSE`.
