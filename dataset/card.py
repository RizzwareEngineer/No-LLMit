import re
from collections import defaultdict
from datetime import date

import folder
from card_text import CARD_TEXT
from schema import DAY_TABLES, TABLES, fingerprint

REPO_PLACEHOLDER = "OWNER/NAME"
FINGERPRINT_RE = re.compile(r"Schema fingerprint: `([0-9a-f]{16})`")

DECISION_NOTES = {
    "decision_id": "The decision's id: `hand_id`, a dash and the two-digit decision number; joins to `attempts.decision_id`.",
    "hand_id": "The hand: `session_id`, a dash and the six-digit hand number; joins to `hands` and `seats`.",
    "decision_number": "1-based order of this decision within the hand.",
    "session_id": "One table's run: a new one starts each time the engine restarts, with every stack reset to the table's buy-in.",
    "table_key": "The table as `SB-BB-DEPTHbb`, e.g. `5-10-200bb`.",
    "day": "America/New_York date the hand started; the folder `day=YYYY-MM-DD` holds it.",
    "decided_at": "UTC time the engine received the answer for this turn, or learned that none would come.",
    "small_blind": "Small blind of the hand, in chips.",
    "big_blind": "Big blind of the hand, in chips.",
    "table_buy_in": "The table's starting stack in chips (each rebuy tops a broke player back up to it).",
    "player": "The player's display name at the table; the name stays with one model in the lineup.",
    "model_requested": "The model id the model service asked the provider for (the seat's when the turn's record has none); null when no turn of this player in the hand has one.",
    "model_served": "The model id the provider reported serving this turn, from the last call that reported one; null when none did.",
    "served_matches_requested": "True when `model_served` equals `model_requested` as text; null when either is null.",
    "upstream_provider": "The host OpenRouter routed the turn to, from the last call that reported one; null when none did.",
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
    "reasoning_text": "The reasoning text the provider returned with the final reply; null when none.",
    "parsed_action": "What the parser read in the final reply: fold, check, call, bet, raise or all_in; null when nothing was read.",
    "parsed_raise_to": "The bet or raise total the model stated (also for a raise to the all-in total, written all_in); null otherwise.",
    "parsed_reason": "The REASON line the parser read in the final reply; null when nothing was read.",
    "status": "How the turn ended; see Status values. Anything but `ok` means the engine played a fallback (check if free, else fold).",
    "retried": "True when the first reply was unreadable or illegal and the model was asked once more.",
    "rejected_reply": "The first reply of a retried decision; null when not retried.",
    "rejection_reason": "The problem code of the first reply of a retried decision; null when not retried.",
    "retry_prompt": "The follow-up message sent between the two replies of a retried decision; null when not retried.",
    "error": "The provider or service error text, when there was one.",
    "fallback_reason": "Why the engine played a fallback move; null when it played the model's move.",
    "finish_reason": "The provider's finish reason for the final call (`stop`, `length`, ...); null when not reported.",
    "played_action": "What the engine applied: fold, check, call, bet or raise (an all-in is the move it made, with `is_all_in` true).",
    "is_all_in": "True when this move left the player with no chips behind.",
    "amount_adjusted": "True when status is ok and the chips played differ from what the model stated, e.g. a call for more than the stack played all-in for less; false otherwise; null when an ok move's stated size is unknown.",
    "chips_added": "Chips this move took from the stack, before any uncalled chips come back; 0 for fold and check.",
    "street_total": "The player's total put in on this street after this move.",
    "hand_net_bb": "This player's result for the whole hand in big blinds (copied from `seats.net_bb`): an outcome known only after the hand, the same on every decision of that player in that hand. Never sum it over decision rows.",
    "hand_all_in_ev_net_bb": "This player's all-in adjusted result for the whole hand in big blinds (copied from `seats.all_in_ev_net_bb`); the same warning as `hand_net_bb` applies.",
    "turn_latency_ms": "The whole turn in milliseconds, every call and pause included; null when the engine got no answer from the model service.",
    "model_latency_ms": "The final call's latency in milliseconds, measured as `attempts.latency_ms` is; null when that call was never sent.",
    "tokens_in": "Prompt tokens summed over the turn's calls; null when the provider reported none.",
    "tokens_out": "Completion tokens summed over the turn's calls; null when the provider reported none.",
    "reasoning_tokens": "Reasoning tokens summed over the turn's calls; null when the provider reported none.",
    "cached_tokens": "Cached prompt tokens summed over the turn's calls; null when the provider reported none.",
    "cost_usd": "Provider cost in US dollars summed over the turn's calls; null when unreported. A call that timed out reports nothing, though it may have been billed.",
    "generation_id": "The provider's id for the final call; null when none.",
}
HAND_NOTES = {
    "hand_id": "The hand: `session_id`, a dash and the six-digit hand number.",
    "session_id": DECISION_NOTES["session_id"],
    "table_key": DECISION_NOTES["table_key"],
    "hand_number": "The hand's number within its session, from 1; gaps are hands that do not count (see What is not in the data).",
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
    "pots": "The pots the engine paid, main pot first: each pot's amount, the seats that could win it, and the seats that won it, in seat order from the button's left. They share it equally; chips left over go one each to the first of them. Uncalled chips are not in the pots, so the amounts sum to `pot`.",
    "showdown": "True when two or more players showed their cards at the end.",
    "n_decisions": "Decisions in the hand (rows in `decisions`).",
    "prompt_version": "The prompt version every decision of the hand used; null when they differ. A hand without a decision carries the version in use at the time.",
    "engine_commit": "The engine build's git commit; null when unknown.",
}
SEAT_NOTES = {
    "hand_id": HAND_NOTES["hand_id"],
    "session_id": DECISION_NOTES["session_id"],
    "table_key": DECISION_NOTES["table_key"],
    "day": DECISION_NOTES["day"],
    "seat": DECISION_NOTES["seat"],
    "player": DECISION_NOTES["player"],
    "model_requested": "The model id last requested for this seat in the hand; null when none was.",
    "model_served": "The model id the provider last reported for this seat in the hand; null when the seat made no decision or none was reported.",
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
    "showdown_hand": "The seat's best five-card hand in the engine's own words, e.g. `Two Pair, Aces and 9s`; null when the seat did not show down.",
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
    "problem": "The same problem in words; the retry prompt tells the model the first reply's.",
    "finish_reason": "The provider's finish reason for this call.",
    "model_served": "The model id the provider reported for this call.",
    "upstream_provider": "The host the call was routed to.",
    "generation_id": "The provider's id for this call.",
    "tokens_in": "Prompt tokens of this call; null when unreported.",
    "tokens_out": "Completion tokens of this call; null when unreported.",
    "reasoning_tokens": "Reasoning tokens of this call; null when unreported.",
    "cached_tokens": "Cached prompt tokens of this call; null when unreported.",
    "cost_usd": "Provider cost of this call in US dollars; null when unreported.",
    "latency_ms": "Latency in milliseconds of this call's last try; earlier tries (`provider_retries`) and the pauses between them are not counted; null when the call was never sent.",
    "provider_retries": "Times this call was retried after a network or provider failure.",
    "timed_out": "True when this call ran out of time.",
    "error": "The provider error text for this call, when there was one.",
}
PROMPT_VERSION_NOTES = {
    "prompt_version": DECISION_NOTES["prompt_version"],
    "system_prompt": "The system prompt sent with every decision of this version; null when the version came without it.",
    "temperature": "Sampling temperature; null when the version came without its settings.",
    "max_tokens": "Completion token limit per call; null as for `temperature`.",
    "reasoning_max_tokens": "Reasoning token limit per call; null as for `temperature`.",
    "turn_budget_s": "Seconds a whole turn may take, every call included; null as for `temperature`.",
    "retry_limit": "Retries after an unreadable or illegal reply; null as for `temperature`.",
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
    "illegal": "The last answer was read but was not a legal move; the engine played the fallback. A later try that got no answer does not count.",
    "unparseable": "No move could be read from the last answer; the engine played the fallback. A later try that got no answer does not count.",
    "timeout": "The first call ran out of time, so there was no reply; a provider failure, not the model's choice.",
    "api_error": "The provider failed (network, rate limit, server error); a provider failure.",
    "service_error": "The model service failed or gave no answer the engine could use; not the model's miss.",
    "engine_rejected": "The model service accepted the reply but the engine refused it; the engine played the fallback.",
}
PROBLEM_NOTES = {
    "no_action": "No ACTION line was found.",
    "only_the_move": "The ACTION line was not only a move.",
    "one_action": "The reply held more than one ACTION line, and they did not match.",
    "too_long": "The reply was longer than 20,000 characters.",
    "cut_off": "The reply did not end normally (the token limit or a provider's filter, for example) and was not complete.",
    "no_size": "A bet or raise gave no size.",
    "one_number": "A bet or raise size was not one whole number of chips.",
    "not_chips": "A bet or raise size was in big blinds, a multiple or a percentage, not chips.",
    "two_sizes": "The reply gave a bet or raise two different numbers, or a number and `all-in`.",
    "below_min": "The bet or raise was below the minimum.",
    "above_max": "The bet or raise was above the maximum (the stack).",
    "only_all_in": "The only legal bet or raise was all-in, and the reply did not give the all-in total.",
    "no_raise": "No bet or raise was legal.",
    "check_facing_bet": "Check while facing a bet.",
    "nothing_to_call": "Call with nothing to call.",
    "not_legal": "Any other move that was not on the legal list.",
    "timeout": "The call, or the whole turn, ran out of time.",
    "api_error": "The provider failed.",
    "parser_error": "The reply parser itself failed (a service bug, not the model's miss).",
}
ONE_DAY = folder.day_folder("YYYY-MM-DD")
FILE_NOTES = {
    f"{ONE_DAY}/{folder.table_file('decisions')}": "One row per decision; works alone, without a join.",
    f"{ONE_DAY}/{folder.table_file('hands')}": "One row per hand.",
    f"{ONE_DAY}/{folder.table_file('seats')}": "One row per player dealt into a hand.",
    f"{ONE_DAY}/{folder.table_file('attempts')}": "One row per model call (a retried decision has two, one the model service failed to answer has none).",
    f"{ONE_DAY}/{folder.RECORDS}": "The engine's raw hand records, one JSON object per line (the format of engine/history/history.go).",
    f"{ONE_DAY}/{folder.HISTORIES}": "PokerStars-format hand histories for trackers; a fallback move carries a chat line `NAME said, \"engine fallback: STATUS\"`.",
    folder.PROMPT_VERSIONS_FILE: "One row per prompt version, with its system prompt and settings.",
    folder.VOIDED_FILE: "Voided hands per day, for the days whose count could be read.",
}


def schema_md(name):
    schema, notes = TABLES[name], NOTES[name]
    return "| column | type | meaning |\n|---|---|---|\n" + rows((f"`{f.name}`", f"`{f.type}`", notes[f.name]) for f in schema)


def undocumented():
    return [f"{name}.{f.name}" for name, schema in TABLES.items() for f in schema if not NOTES[name].get(f.name)]


def published_fingerprint(text):
    m = FINGERPRINT_RE.search(text or "")
    return m.group(1) if m else ""


def rows(cells):
    return "\n".join(f"| {' | '.join(str(c) for c in row)} |" for row in cells)


def code_rows(notes):
    return rows((f"`{code}`", note) for code, note in notes.items())


def day_span(days):
    return f"{min(days)} to {max(days)}" if days else "no days yet"


def lineup_rows(seats):
    days = defaultdict(set)
    for s in seats:
        if s["model_served"]:
            days[s["player"], s["model_served"]].add(s["day"])
    return rows((player, f"`{model}`", min(d), max(d)) for (player, model), d in sorted(days.items()))


def prompt_version_rows(versions):
    columns = ("first_day", "last_day", "hands", "temperature", "max_tokens", "retry_limit")
    return rows([f"`{v['prompt_version']}`", *("-" if v[c] is None else v[c] for c in columns)] for v in versions)


def voided_text(voided):
    if not voided:
        return "No day's voided hands could be counted yet."
    counted = f"Voided hands were counted on {len(voided)} day(s);"
    some = rows((v["day"], v["voided_hands"]) for v in voided if v["voided_hands"])
    if not some:
        return f"{counted} none of them had any."
    return f"{counted} the days with any are listed below.\n\n| day | voided hands |\n|---|---|\n{some}"


def tag_list(tags, repo):
    if not tags:
        return "- No tag yet; the first one is made at the start of the next month."
    return "\n".join(f"- `{t}`: https://huggingface.co/datasets/{repo}/tree/{t}" for t in sorted(tags))


def write_card(out, repo):
    repo = repo or REPO_PLACEHOLDER
    hands = folder.read_table(out, "hands", ["day"])
    days = {h["day"] for h in hands}
    text = CARD_TEXT.substitute(
        {f"{name}_files": folder.every_day(name) for name in DAY_TABLES},
        prompt_versions_file=folder.PROMPT_VERSIONS_FILE,
        repo=repo,
        hand_count=len(hands),
        day_count=len(days),
        span=day_span(days),
        tags=tag_list(folder.read_words(out, folder.TAGS), repo),
        files=code_rows(FILE_NOTES),
        tables="\n\n".join(f"### {name}\n\n{schema_md(name)}" for name in TABLES),
        statuses=code_rows(STATUS_NOTES),
        problems=code_rows(PROBLEM_NOTES),
        voided=voided_text(folder.read_voided(out)),
        lineup=lineup_rows(folder.read_table(out, "seats", ["day", "player", "model_served"])),
        prompt_versions=prompt_version_rows(folder.read_prompt_versions(out)),
        fingerprint=fingerprint(),
        year=date.today().year,
    )
    folder.write_card(out, text)
    return text
