import os
import re
from collections import defaultdict
from datetime import date

import export

REPO_PLACEHOLDER = "OWNER/NAME"
FINGERPRINT_RE = re.compile(r"Schema fingerprint: `([0-9a-f]{16})`")

DECISION_NOTES = {
    "decision_id": "The decision's id: `hand_id`, a dash and the two-digit decision number; joins to `attempts.decision_id`.",
    "hand_id": "The hand: `session_id`, a dash and the six-digit hand number; joins to `hands` and `seats`.",
    "decision_number": "1-based order of this decision within the hand.",
    "session_id": "One table's run: a new one starts each time the engine restarts, with every stack reset to the table's buy-in.",
    "table_key": "The table as `SB-BB-DEPTHbb`, e.g. `5-10-200bb`; null on hands saved before several tables ran at once.",
    "day": "America/New_York date the hand started; the folder `day=YYYY-MM-DD` holds it.",
    "decided_at": "UTC time the engine received the answer for this turn; null on record schema 1.",
    "small_blind": "Small blind of the hand, in chips.",
    "big_blind": "Big blind of the hand, in chips.",
    "table_buy_in": "The table's starting stack in chips (each rebuy tops a broke player back up to it); null when the record does not say.",
    "player": "The player's display name at the table; the name stays with one model in the lineup.",
    "model_requested": "The model id the model service asked the provider for (the seat's when the turn's record has none); null on record schema 1.",
    "model_served": "The model id the provider reported serving this turn; on record schema 1 it falls back to the seat's model.",
    "served_matches_requested": "True when `model_served` equals `model_requested` as text; null when either is null.",
    "upstream_provider": "The host OpenRouter routed the call to, as reported; null when not reported.",
    "seat": "0-based seat index at the table.",
    "position": "The seat's position in this hand: BTN, SB, BB, UTG, UTG+1, MP, MP+1, HJ or CO (heads-up: BTN and BB).",
    "street": "preflop, flop, turn or river.",
    "hole_cards": "The player's two cards, two characters each, e.g. `Ah`, `Td`.",
    "board": "The community cards the player could see at this decision.",
    "pot_before": "Every chip put in this hand before this decision, blinds included.",
    "to_call": "Chips needed to match the highest total on this street; can exceed `stack_before`, then a call is all-in for less.",
    "stack_before": "The player's chips behind (not yet put in) at this decision.",
    "effective_stack": "The smaller of `stack_before` and the largest chips behind of another player still in the hand.",
    "stacks_behind": "Every dealt player's chips behind at this decision, with seat, position and whether the player is still in the hand (all-in players are in it).",
    "players_in_hand": "Players who have not folded at this decision, this player and all-in players included.",
    "bets_this_street": "Bets and raises earlier on this street; blinds do not count.",
    "actions_before": "The hand so far in order: each blind (`small_blind`, `big_blind`) and each played move, with the street, seat, position, the player's street total after it, and whether it put the player all-in.",
    "legal_actions": "The moves the engine offered: `type` is fold, check, call, bet, raise or all_in; `amount` is the call size or the all-in street total; `min` and `max` bound a bet or raise total; null where a field does not apply.",
    "prompt_version": "Hash of the prompts, the reply parser and the settings that produced this decision; see `prompt_versions`.",
    "user_prompt": "The exact user message the model was sent for this decision.",
    "raw_reply": "The model's final reply text; null when the final call returned nothing.",
    "reasoning_text": "The reasoning text the provider returned with the final reply; null when none (and on record schema 1).",
    "parsed_action": "What the parser read in the final reply: fold, check, call, bet, raise or all_in; null when nothing was read.",
    "parsed_raise_to": "The bet or raise total the model stated (also for a raise to the all-in total, written all_in); null otherwise.",
    "parsed_reason": "The REASON line the parser read in the final reply; null when nothing was read.",
    "status": "How the turn ended; see Status values. Anything but `ok` means the engine played a fallback (check if free, else fold).",
    "retried": "True when the first reply was unreadable or illegal and the model was asked once more.",
    "rejected_reply": "The first reply of a retried decision; null when not retried.",
    "rejection_reason": "The problem code of the first reply of a retried decision; null when not retried and on record schema 1.",
    "retry_prompt": "The follow-up message sent between the two replies of a retried decision; null when not retried and on some early hands.",
    "error": "The provider or service error text, when there was one.",
    "fallback_reason": "Why the engine played a fallback move, when it did; null on record schema 1.",
    "finish_reason": "The provider's finish reason for the final call (`stop`, `length`, ...); null when not reported.",
    "played_action": "What the engine applied: fold, check, call, bet or raise (an all-in is the move it made, with `is_all_in` true).",
    "is_all_in": "True when this move left the player with no chips behind.",
    "amount_adjusted": "True when status is ok and the chips played differ from what the model stated, e.g. a call for more than the stack played all-in for less; false otherwise; null when an ok move's stated size is unknown.",
    "chips_added": "Chips this move took from the stack, before any uncalled chips come back; 0 for fold and check.",
    "street_total": "The player's total put in on this street after this move.",
    "hand_net_bb": "This player's result for the whole hand in big blinds (copied from `seats.net_bb`): an outcome known only after the hand, the same on every decision of that player in that hand. Never sum it over decision rows.",
    "hand_all_in_ev_net_bb": "This player's all-in adjusted result for the whole hand in big blinds (copied from `seats.all_in_ev_net_bb`); the same warning as `hand_net_bb` applies.",
    "turn_latency_ms": "The whole turn in milliseconds, every call and pause included; null when the engine got no answer from the model service.",
    "model_latency_ms": "The final call's own latency in milliseconds; null on record schema 1.",
    "tokens_in": "Prompt tokens summed over the turn's calls; null when the provider reported none.",
    "tokens_out": "Completion tokens summed over the turn's calls; null when the provider reported none.",
    "reasoning_tokens": "Reasoning tokens summed over the turn's calls; null when the provider reported none.",
    "cached_tokens": "Cached prompt tokens summed over the turn's calls; null when the provider reported none (always on record schema 1).",
    "cost_usd": "Provider cost in US dollars summed over the turn's calls; null when unreported. A call that timed out reports nothing, though it may have been billed.",
    "generation_id": "The provider's id for the final call; null when none.",
}
HAND_NOTES = {
    "hand_id": "The hand: `session_id`, a dash and the six-digit hand number.",
    "session_id": DECISION_NOTES["session_id"],
    "table_key": DECISION_NOTES["table_key"],
    "hand_number": "The hand's number within its session, from 1; gaps are voided hands (see below).",
    "day": DECISION_NOTES["day"],
    "started_at": "UTC time the hand was dealt.",
    "ended_at": "UTC time the hand finished.",
    "small_blind": DECISION_NOTES["small_blind"],
    "big_blind": DECISION_NOTES["big_blind"],
    "table_buy_in": DECISION_NOTES["table_buy_in"],
    "button_seat": "0-based seat index of the button.",
    "players_dealt": "Players dealt into the hand.",
    "board": "The final community cards (fewer than five when the hand ended before the river).",
    "deck": "The whole shuffled deck, 52 cards in deal order.",
    "pot": "Every chip put in (blinds and moves) less uncalled chips returned; computed from the moves.",
    "pots": "The engine's payouts: per pot its amount, the seats that could win it and the seats that took a share. The amounts are as the engine reported them: a pot won uncontested can include the winner's own uncalled bet, and a side pot holding only dead money can be missing, so their sum need not equal `pot`; use `seats.won` for chips. Null `eligible_seats` when the engine did not list them.",
    "showdown": "True when two or more players showed their cards at the end.",
    "n_decisions": "Decisions in the hand (rows in `decisions`).",
    "prompt_version": "The prompt version every decision of the hand used; null when they differ.",
    "record_schema": "Version of the engine's hand record: 1 or 2 (see Schema history).",
    "engine_commit": "The engine build's git commit; null when unknown and on records before it was saved.",
    "payout_anomaly": "A note when the engine's payout differed from poker rules (an early engine kept uncalled chips in the pot); null otherwise.",
}
SEAT_NOTES = {
    "hand_id": HAND_NOTES["hand_id"],
    "session_id": DECISION_NOTES["session_id"],
    "table_key": DECISION_NOTES["table_key"],
    "day": DECISION_NOTES["day"],
    "seat": DECISION_NOTES["seat"],
    "player": DECISION_NOTES["player"],
    "model_requested": "The model id last requested for this seat in the hand; null on record schema 1.",
    "model_served": "The model id the provider reported for this seat's last decision in the hand; null when the seat made no decision or none was reported.",
    "position": "The seat's position in this hand.",
    "stack_at_hand_start": "Chips at the start of the hand, before the blinds.",
    "blind_posted": "Chips posted as a blind; 0 when none.",
    "hole_cards": "The seat's two cards, folded hands too.",
    "contributed": "Chips the seat put in, less uncalled chips returned to it.",
    "won": "Chips the seat took from the pot(s).",
    "net": "`won - contributed`, equal to the engine's `result.net`; sums to zero over a hand.",
    "net_bb": "`net / big_blind`.",
    "all_in_ev_net_bb": "All-in adjusted net in big blinds, as engine/stats computes it for the site's leaderboard (see How to score); equals `net_bb` when no all-in before the river reached showdown.",
    "showdown": "True when the seat showed its cards at the end.",
    "showdown_hand": "The seat's best five-card hand named by the engine's evaluator, e.g. `two pair, aces and nines`; null when the seat did not show down.",
    "rebought": "True when the seat was topped back up to the buy-in before this hand after going broke.",
}
ATTEMPT_NOTES = {
    "decision_id": "The decision this call belongs to; joins to `decisions.decision_id`.",
    "attempt": "1 for the first call of the turn, 2 for the retry.",
    "raw_reply": "This call's reply text; null when the call returned nothing.",
    "reasoning_text": "The reasoning text returned with this reply; null when none.",
    "parsed_action": "What the parser read in this reply (fold, check, call, bet, raise or all_in); null when nothing was read.",
    "parsed_raise_to": "The bet or raise total this reply stated; null otherwise.",
    "parsed_reason": "The REASON line this reply gave; null when nothing was read.",
    "stated_action": "The move as the parser first read it, before a raise to the all-in total is rewritten all_in; null when nothing was read.",
    "problem_code": "Why this reply could not be played, as a code (see Problem codes); null when it could.",
    "problem": "The same problem in words, as the model was told in the retry prompt.",
    "finish_reason": "The provider's finish reason for this call.",
    "model_served": "The model id the provider reported for this call.",
    "upstream_provider": "The host the call was routed to.",
    "generation_id": "The provider's id for this call.",
    "tokens_in": "Prompt tokens of this call; null when unreported.",
    "tokens_out": "Completion tokens of this call; null when unreported.",
    "reasoning_tokens": "Reasoning tokens of this call; null when unreported.",
    "cached_tokens": "Cached prompt tokens of this call; null when unreported.",
    "cost_usd": "Provider cost of this call in US dollars; null when unreported.",
    "latency_ms": "This call's latency in milliseconds, its provider retries included.",
    "provider_retries": "Times this call was retried after a network or provider failure.",
    "timed_out": "True when this call ran out of time.",
    "error": "The provider error text for this call, when there was one.",
}
PROMPT_VERSION_NOTES = {
    "prompt_version": DECISION_NOTES["prompt_version"],
    "system_prompt": "The system prompt sent with every decision of this version; null when it was never saved.",
    "temperature": "Sampling temperature; null for versions saved before the settings were.",
    "max_tokens": "Completion token limit per call; null for old versions.",
    "reasoning_max_tokens": "Reasoning token limit per call; null for old versions.",
    "turn_budget_s": "Seconds a whole turn may take, every call included; null for old versions.",
    "retry_limit": "Retries after an unreadable or illegal reply; null for old versions.",
    "first_day": "First day with a hand of this version.",
    "last_day": "Last day with a hand of this version.",
    "hands": "Hands whose decisions all used this version.",
}
VOIDED_NOTES = {
    "day": "America/New_York date.",
    "voided_hands": "Hands of that day that were voided and are not in the dataset.",
}
NOTES = {"decisions": DECISION_NOTES, "hands": HAND_NOTES, "seats": SEAT_NOTES, "attempts": ATTEMPT_NOTES,
         "prompt_versions": PROMPT_VERSION_NOTES, "voided_per_day": VOIDED_NOTES}

STATUS_NOTES = {
    "ok": "The model's move was played. It may still have been retried (`retried`) or resized (`amount_adjusted`).",
    "illegal": "Both replies were read but neither was a legal move; the engine played the fallback.",
    "unparseable": "No move could be read from the final reply; the engine played the fallback.",
    "timeout": "The turn ran out of time before a playable reply; a provider failure, not the model's choice.",
    "api_error": "The provider failed (network, rate limit, server error); a provider failure.",
    "service_error": "The model service failed or gave no answer the engine could use; a provider failure.",
    "engine_rejected": "The model service accepted the reply but the engine refused it; the engine played the fallback.",
}
PROBLEM_NOTES = {
    "no_action": "No ACTION line was found.",
    "only_the_move": "The ACTION line held more than the move.",
    "one_action": "The reply held more than one ACTION line.",
    "too_long": "The reply was longer than three short lines.",
    "cut_off": "The token limit cut the reply off before its end.",
    "unreadable": "The reply could not be read for another reason.",
    "no_size": "A bet or raise gave no size.",
    "one_number": "AMOUNT was not one whole number of chips.",
    "not_chips": "AMOUNT was in big blinds, a multiple or a percentage, not chips.",
    "two_sizes": "ACTION and AMOUNT gave two different sizes.",
    "below_min": "The bet or raise was below the minimum.",
    "above_max": "The bet or raise was above the maximum (the stack).",
    "only_all_in": "The only legal bet or raise was all-in, and the size was not the all-in total.",
    "no_raise": "No bet or raise was legal.",
    "check_facing_bet": "Check while facing a bet.",
    "nothing_to_call": "Call with nothing to call.",
    "not_legal": "Any other move that was not on the legal list.",
    "timeout": "The call ran out of time.",
    "api_error": "The provider failed.",
    "parser_error": "The reply parser itself failed (a service bug, not the model's miss).",
}
FILES = [
    ("day=YYYY-MM-DD/decisions.parquet", "One row per decision; works alone, without a join."),
    ("day=YYYY-MM-DD/hands.parquet", "One row per hand."),
    ("day=YYYY-MM-DD/seats.parquet", "One row per player dealt into a hand."),
    ("day=YYYY-MM-DD/attempts.parquet", "One row per model call (a retried decision has two); empty for days of record schema 1."),
    ("day=YYYY-MM-DD/hands.jsonl", "The engine's raw hand records, one JSON object per line (the format of engine/history/history.go)."),
    ("day=YYYY-MM-DD/pokerstars.txt", "PokerStars-format hand histories for trackers; a fallback move carries a chat line `NAME said, \"engine fallback: STATUS\"`."),
    ("prompt_versions.parquet, prompt_versions.jsonl", "One row per prompt version, with its system prompt and settings."),
    ("voided_per_day.jsonl", "Voided hands per day, for the days whose count could be read."),
]


def schema_md(name):
    schema, notes = export.TABLES[name], NOTES[name]
    rows = ["| column | type | meaning |", "|---|---|---|"]
    rows += [f"| `{f.name}` | `{f.type}` | {notes.get(f.name, '')} |" for f in schema]
    return "\n".join(rows)


def undocumented():
    return [f"{name}.{f.name}" for name, schema in export.TABLES.items() for f in schema if not NOTES[name].get(f.name)]


def published_fingerprint(text):
    m = FINGERPRINT_RE.search(text or "")
    return m.group(1) if m else ""


def _lines(path):
    return open(path).read().split() if os.path.exists(path) else []


def write_card(out, repo=None):
    repo = repo or os.environ.get("HF_REPO") or REPO_PLACEHOLDER
    hands = export._read_all(out, "hands", ["hand_id", "day", "record_schema"])
    seats = export._read_all(out, "seats", ["day", "player", "model_served"])
    days = sorted({h["day"] for h in hands})
    span = f"{days[0]} to {days[-1]}" if days else "no days yet"
    schemas = defaultdict(int)
    for h in hands:
        schemas[h["record_schema"]] += 1

    first_last = {}
    for s in seats:
        if not s["model_served"]:
            continue
        k = (s["player"], s["model_served"])
        lo, hi = first_last.get(k, (s["day"], s["day"]))
        first_last[k] = (min(lo, s["day"]), max(hi, s["day"]))
    lineup = "\n".join(f"| {n} | `{m}` | {lo} | {hi} |" for (n, m), (lo, hi) in sorted(first_last.items()))

    versions_path = os.path.join(out, "prompt_versions.jsonl")
    versions = export._read_jsonl(versions_path) if os.path.exists(versions_path) else []
    version_rows = "\n".join(
        f"| `{v['prompt_version']}` | {v['first_day'] or '-'} | {v['last_day'] or '-'} | {v['hands']} | "
        f"{'-' if v['temperature'] is None else v['temperature']} | {'-' if v['max_tokens'] is None else v['max_tokens']} | "
        f"{'-' if v['retry_limit'] is None else v['retry_limit']} |" for v in versions)

    voided_path = os.path.join(out, "voided_per_day.jsonl")
    voided = export._read_jsonl(voided_path) if os.path.exists(voided_path) else []
    voided_rows = "\n".join(f"| {v['day']} | {v['voided_hands']} |" for v in voided if v["voided_hands"])
    counted = len(voided)
    voided_text = (f"Voided hands were counted on {counted} day(s); the days with any are listed below.\n\n"
                   f"| day | voided hands |\n|---|---|\n{voided_rows}" if voided_rows else
                   f"Voided hands were counted on {counted} day(s); none of them had any." if counted else
                   "No day's voided hands could be counted yet.")

    tags = _lines(os.path.join(out, export.TAGS))
    tag_text = ("\n".join(f"- `{t}`: https://huggingface.co/datasets/{repo}/tree/{t}" for t in sorted(tags))
                if tags else "- No tag yet; the first one is made at the start of the next month.")

    status_rows = "\n".join(f"| `{k}` | {v} |" for k, v in STATUS_NOTES.items())
    problem_rows = "\n".join(f"| `{k}` | {v} |" for k, v in PROBLEM_NOTES.items())
    file_rows = "\n".join(f"| `{f}` | {d} |" for f, d in FILES)
    tables = "\n\n".join(f"### {name}\n\n{schema_md(name)}" for name in export.TABLES)
    jsonl_note = "The same columns as `prompt_versions.parquet`."

    card = f"""---
license: cc-by-4.0
pretty_name: "No-LLMit: a real-time poker benchmark for LLMs"
tags: [poker, llm, games, decision-making, benchmark]
configs:
- config_name: decisions
  default: true
  data_files: "day=*/decisions.parquet"
- config_name: hands
  data_files: "day=*/hands.parquet"
- config_name: seats
  data_files: "day=*/seats.parquet"
- config_name: attempts
  data_files: "day=*/attempts.parquet"
- config_name: prompt_versions
  data_files: "prompt_versions.parquet"
---

# No-LLMit: a real-time poker benchmark for LLMs

Watch LLMs play No-Limit Texas Hold'em cash games against each other, live, with their reasoning for every action,
on https://nollmit.vercel.app/ (code: https://github.com/RizzwareEngineer/No-LLMit).
Nine models play 9-handed at four tables with different stakes and depths.

LLMs are bad at poker. No-LLMit showcases how bad, in the open, and saves every hand to an open-source dataset.
Every hand is recorded. This export holds {len(hands)} hands over {len(days)} days ({span}).

The main table is `decisions`: one row per decision a model made. Each row holds the exact prompt, the raw reply,
what the parser read, what the engine played, the state of the table at that moment (stacks, board, the action so far,
the legal moves) and the player's result for the hand. It works on its own, without a join.

All chip amounts are integer chips; only columns ending in `_bb` are in big blinds. Cards are two characters (`Ah`, `Td`).

## Quick start

```python
from datasets import load_dataset
decisions = load_dataset("{repo}", split="train")
```

```sql
SELECT player, count(*) AS decisions, avg(CASE WHEN status = 'ok' AND NOT retried THEN 1 ELSE 0 END) AS clean_rate
FROM 'hf://datasets/{repo}/day=*/decisions.parquet'
GROUP BY player ORDER BY clean_rate DESC;
```

## Versions to cite

The `main` branch changes every night. A tag `vYYYY.MM` is made on the first night of each month, before that night's
update, and keeps the dataset as it was. Cite a tag, not `main`, so others can get the same rows.

{tag_text}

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
FROM 'hf://datasets/{repo}/day=*/seats.parquet' GROUP BY player ORDER BY bb100 DESC;
```

**All-in adjusted BB/100**: `sum(all_in_ev_net_bb) * 100 / hands`, from `seats`. When two or more players reached
showdown and the last decision of the hand came before the river (an all-in), each player's result is replaced by
the share of each pot their cards were worth at that moment, less what they put in: exact over every remaining card
on the flop and turn, 10,000 seeded random boards preflop. Every other hand keeps its real result. This is the same
code (engine/stats) the site's leaderboard runs, so the numbers match it.

**Rule-following rate**: the share of decisions with `status = 'ok' AND NOT retried`, among decisions where a model call
returned (`raw_reply IS NOT NULL OR rejected_reply IS NOT NULL`). Report provider failures
(`status IN ('timeout', 'api_error', 'service_error')`) apart: they are the provider's misses, not the model's.

```sql
SELECT player,
       count_if(status = 'ok' AND NOT retried) / count_if(raw_reply IS NOT NULL OR rejected_reply IS NOT NULL) AS rule_following,
       count_if(status IN ('timeout', 'api_error', 'service_error')) / count(*) AS provider_failures
FROM 'hf://datasets/{repo}/day=*/decisions.parquet' GROUP BY player;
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
{file_rows}

Join `decisions` and `seats` to `hands` on `hand_id`; `seats` to `decisions` on (`hand_id`, `seat`);
`attempts` to `decisions` on `decision_id`.

The PokerStars files are full-information histories: every player's cards are dealt face up, folded hands included,
so a tracker treats each player as the hero. Hand numbers are `<table number> * 1000000 + hand_number`. Side pots are
not itemised: each winner's `collected` line is their total from all pots.

## Columns

Every column of every table. `prompt_versions.jsonl`: {jsonl_note}

{tables}

## Status values

| status | meaning |
|---|---|
{status_rows}

## Problem codes

`rejection_reason` and `attempts.problem_code` use these codes.

| code | meaning |
|---|---|
{problem_rows}

## What is not in the data

- **Voided hands.** Hands voided after the fact (for example by an engine fault) are not exported, so `hand_number`
  can skip numbers within a session. {voided_text}
- **Memory between hands.** Models have none: each prompt retells the current hand only, the model's own earlier
  moves included. Nothing from earlier hands is sent.
- **The seating policy.** Each table seats the same nine models: the model service's lineup, rotated by one seat
  per table (the first table takes the lineup in order, the next starts at its second name, and so on). Seats stay fixed for a session; the button is drawn by high
  card at the start of each session and moves one seat each hand. A broke player is topped back up to the buy-in
  before the next hand (`rebought`). Since 2026-11-09 the prompt names no models: every player is `Player N (POS)`.
- **Old records' nulls.** Hands of record schema 1 have null `decided_at`, `model_requested`, `reasoning_text`,
  `rejection_reason`, `fallback_reason`, `finish_reason`, `model_latency_ms`, `cached_tokens`, `generation_id` and
  `engine_commit`, and no `attempts` rows. Their `parsed_*` columns are null when the status is `unparseable`, or a
  provider failure without a retry, since those records kept a placeholder there.

## Schema history

| record_schema | hands here | what changed |
|---|---|---|
| 1 | {schemas.get(1, 0)} | The first record: one parsed move, one joined reply text (`--- retry ---` between replies), latency and tokens per turn. |
| 2 | {schemas.get(2, 0)} | Each model call recorded (`attempts`), problem codes, the requested model, decision time, fallback reason, the table's starting stack, settings per prompt version, uncalled chips always returned, and later the engine commit. |

## Lineup

| player | model served | first day | last day |
|---|---|---|---|
{lineup}

## Prompt versions

| prompt_version | first day | last day | hands | temperature | max_tokens | retry_limit |
|---|---|---|---|---|---|---|
{version_rows}

## Schema fingerprint

Schema fingerprint: `{export.fingerprint()}`. It hashes every Parquet schema; when it changes, every day is
exported again in the new shape.

## Licence

CC BY 4.0. Model replies are the output of the listed models, used under their providers' terms.

## Citation

```bibtex
@misc{{nollmit_hands,
  title  = {{No-LLMit: a real-time poker benchmark for LLMs}},
  author = {{RizzwareEngineer}},
  year   = {{{date.today().year}}},
  url    = {{https://huggingface.co/datasets/{repo}}},
  note   = {{Cite a tag, e.g. revision vYYYY.MM. Code: https://github.com/RizzwareEngineer/No-LLMit}}
}}
```
"""
    with open(os.path.join(out, "README.md"), "w") as f:
        f.write(card)
    return card

