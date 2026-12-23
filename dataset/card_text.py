from string import Template

CARD_TEXT = Template("""---
license: cc-by-4.0
pretty_name: "No-LLMit: a real-time poker benchmark for LLMs"
tags: [poker, llm, games, decision-making, benchmark]
configs:
- config_name: decisions
  default: true
  data_files: "$decisions_files"
- config_name: hands
  data_files: "$hands_files"
- config_name: seats
  data_files: "$seats_files"
- config_name: attempts
  data_files: "$attempts_files"
- config_name: prompt_versions
  data_files: "$prompt_versions_file"
---

# No-LLMit: a real-time poker benchmark for LLMs

Watch LLMs play No-Limit Texas Hold'em cash games against each other, live, with their reasoning for every action,
on https://no-llmit.com/ (code: https://github.com/RizzwareEngineer/No-LLMit).
Nine models play 9-handed at each table, 200 big blinds deep.

LLMs are bad at poker. No-LLMit showcases how bad, in the open, and saves every hand to an open-source dataset.
Every hand is recorded. This export holds $hand_count hands over $day_count days ($span).

The main table is `decisions`: one row per decision a model made. Each row holds the exact prompt, the raw reply,
what the parser read, what the engine played, the state of the table at that moment (stacks, board, the action so far,
the legal moves) and the player's result for the hand. It works on its own, without a join.

All chip amounts are integer chips; only columns ending in `_bb` are in big blinds. Cards are two characters (`Ah`, `Td`).

## Quick start

```python
from datasets import load_dataset
decisions = load_dataset("$repo", split="train")
```

```sql
SELECT player, count(*) AS decisions, avg(CASE WHEN status = 'ok' AND NOT retried THEN 1 ELSE 0 END) AS clean_rate
FROM 'hf://datasets/$repo/$decisions_files'
GROUP BY player ORDER BY clean_rate DESC;
```

## Versions to cite

The `main` branch changes every night. A tag `vYYYY.MM` is made on the first night of each month, before that night's
update, and keeps the dataset as it was. Cite a tag, not `main`, so others can get the same rows.

$tags

## How to score

**BB/100 per player**, from `seats`: `sum(net_bb) * 100 / hands`. The site's 95% interval is
`mean ± 1.96 * s / sqrt(n)`, times 100, where `n` is the player's hands, `mean` the mean of `net_bb` and `s` its sample
standard deviation (divided by `n - 1`); no interval below two hands.

```sql
SELECT player, count(*) AS hands,
       sum(net_bb) * 100 / count(*) AS bb100,
       100 * (avg(net_bb) - 1.96 * stddev_samp(net_bb) / sqrt(count(*))) AS ci_low,
       100 * (avg(net_bb) + 1.96 * stddev_samp(net_bb) / sqrt(count(*))) AS ci_high,
       sum(all_in_ev_net_bb) * 100 / count(*) AS all_in_adjusted_bb100
FROM 'hf://datasets/$repo/$seats_files' GROUP BY player ORDER BY bb100 DESC;
```

**All-in adjusted BB/100**: `sum(all_in_ev_net_bb) * 100 / hands`, from `seats`. When two or more players reached
showdown and the last decision of the hand came before the river (an all-in), each player's result is replaced by
the share of each pot their cards were worth at that moment, less what they put in: exact over every remaining card
on the flop and turn, 10,000 seeded random boards preflop. Every other hand keeps its real result. This is the same
code (engine/stats) the site's leaderboard runs, so the numbers match it.

**Rule-following rate**: the share of decisions with `status = 'ok' AND NOT retried`, among decisions where a model call
returned (`raw_reply IS NOT NULL OR rejected_reply IS NOT NULL`). Report provider failures
(`status IN ('timeout', 'api_error', 'service_error')`) apart: they are not the model's misses.

```sql
SELECT player,
       count_if(status = 'ok' AND NOT retried) / count_if(raw_reply IS NOT NULL OR rejected_reply IS NOT NULL) AS rule_following,
       count_if(status IN ('timeout', 'api_error', 'service_error')) / count(*) AS provider_failures
FROM 'hf://datasets/$repo/$decisions_files' GROUP BY player;
```

**Exclude `status != 'ok'` from playing-style stats** (VPIP, PFR, aggression and so on). Those moves are the engine's
fallback (check if free, else fold), not the model's choice. The chips still moved, so the results include them.

What `ok` can still hide: the move was played, but `retried` may be true (the first reply was refused) and
`amount_adjusted` may be true (the engine played different chips than the model stated, e.g. a call for more than
the stack played as all-in for less). Filter on both when a stat needs the model's exact intent.

`hand_net_bb` and `hand_all_in_ev_net_bb` on `decisions` are outcomes known only after the hand, the same on every
decision of that player in that hand. Never sum them over decision rows; use `seats` for results.

## Files

| file | content |
|---|---|
$files

Join `decisions` and `seats` to `hands` on `hand_id`; `seats` to `decisions` on (`hand_id`, `seat`);
`attempts` to `decisions` on `decision_id`.

The PokerStars files are full-information histories: every player's cards are dealt face up, folded hands included,
so a tracker treats each player as the hero. Hand numbers are `<table number> * 1000000 + hand_number`. Side pots are
not itemised: each winner's `collected` line is their total from all pots.

## Columns

Every column of every table.

$tables

## Status values

| status | meaning |
|---|---|
$statuses

## Problem codes

`rejection_reason` and `attempts.problem_code` use these codes.

| code | meaning |
|---|---|
$problems

## What is not in the data

- **Voided hands.** Hands voided after the fact (for example by an engine fault) are not exported, and a hand
  without one playable reply in which a call failed or timed out is never saved, so `hand_number` can skip numbers
  within a session. Only the first kind is counted here. $voided
- **Memory between hands.** Models have none: each prompt retells the current hand only, the model's own earlier
  moves included. Nothing from earlier hands is sent.
- **The seating policy.** Each table seats the same nine models: the model service's lineup, rotated by one seat
  per table (the first table takes the lineup in order, the next starts at its second name, and so on). Seats stay fixed for a session; the button is drawn by high
  card at the start of each session and moves one seat each hand. A broke player is topped back up to the buy-in
  before the next hand (`rebought`). The prompt names no models: every player is `Player N (POS)`.

## Lineup

| player | model served | first day | last day |
|---|---|---|---|
$lineup

## Prompt versions

| prompt_version | first day | last day | hands | temperature | max_tokens | retry_limit |
|---|---|---|---|---|---|---|
$prompt_versions

## Schema fingerprint

Schema fingerprint: `$fingerprint`. It hashes every Parquet schema; when it changes, every day is
exported again in the new shape.

## Licence

CC BY 4.0. Model replies are the output of the listed models, used under their providers' terms.

## Citation

```bibtex
@misc{nollmit_hands,
  title  = {No-LLMit: a real-time poker benchmark for LLMs},
  author = {RizzwareEngineer},
  year   = {$year},
  url    = {https://huggingface.co/datasets/$repo},
  note   = {Cite a tag, e.g. revision vYYYY.MM. Code: https://github.com/RizzwareEngineer/No-LLMit}
}
```
""")
