import hashlib

import pyarrow as pa

TS = pa.timestamp("us", tz="UTC")
CARDS = pa.list_(pa.string())
SEAT_LIST = pa.list_(pa.int8())
LEGAL = pa.struct([("type", pa.string()), ("amount", pa.int64()), ("min", pa.int64()), ("max", pa.int64())])
BEHIND = pa.struct([("seat", pa.int8()), ("position", pa.string()), ("stack", pa.int64()), ("in_hand", pa.bool_())])
BEFORE = pa.struct([("street", pa.string()), ("seat", pa.int8()), ("position", pa.string()), ("action", pa.string()),
                    ("street_total", pa.int64()), ("is_all_in", pa.bool_())])
POT = pa.struct([("amount", pa.int64()), ("eligible_seats", SEAT_LIST), ("winner_seats", SEAT_LIST)])

DECISIONS = pa.schema([
    ("decision_id", pa.string()), ("hand_id", pa.string()), ("decision_number", pa.int16()),
    ("session_id", pa.string()), ("table_key", pa.string()), ("day", pa.string()), ("decided_at", TS),
    ("small_blind", pa.int32()), ("big_blind", pa.int32()), ("table_buy_in", pa.int64()),
    ("player", pa.string()), ("model_requested", pa.string()), ("model_served", pa.string()),
    ("served_matches_requested", pa.bool_()), ("upstream_provider", pa.string()),
    ("seat", pa.int8()), ("position", pa.string()), ("street", pa.string()),
    ("hole_cards", CARDS), ("board", CARDS), ("pot_before", pa.int64()), ("to_call", pa.int64()),
    ("stack_before", pa.int64()), ("effective_stack", pa.int64()), ("stacks_behind", pa.list_(BEHIND)),
    ("players_in_hand", pa.int8()), ("bets_this_street", pa.int8()), ("actions_before", pa.list_(BEFORE)),
    ("legal_actions", pa.list_(LEGAL)), ("prompt_version", pa.string()), ("user_prompt", pa.string()),
    ("raw_reply", pa.string()), ("reasoning_text", pa.string()), ("parsed_action", pa.string()),
    ("parsed_raise_to", pa.int64()), ("parsed_reason", pa.string()), ("status", pa.string()),
    ("retried", pa.bool_()), ("rejected_reply", pa.string()), ("rejection_reason", pa.string()),
    ("retry_prompt", pa.string()), ("error", pa.string()), ("fallback_reason", pa.string()),
    ("finish_reason", pa.string()), ("played_action", pa.string()), ("is_all_in", pa.bool_()),
    ("amount_adjusted", pa.bool_()), ("chips_added", pa.int64()), ("street_total", pa.int64()),
    ("hand_net_bb", pa.float64()), ("hand_all_in_ev_net_bb", pa.float64()),
    ("turn_latency_ms", pa.int64()), ("model_latency_ms", pa.int64()), ("tokens_in", pa.int64()),
    ("tokens_out", pa.int64()), ("reasoning_tokens", pa.int64()), ("cached_tokens", pa.int64()),
    ("cost_usd", pa.float64()), ("generation_id", pa.string()),
])
HANDS = pa.schema([
    ("hand_id", pa.string()), ("session_id", pa.string()), ("table_key", pa.string()), ("hand_number", pa.int32()),
    ("day", pa.string()), ("started_at", TS), ("ended_at", TS), ("small_blind", pa.int32()),
    ("big_blind", pa.int32()), ("table_buy_in", pa.int64()), ("button_seat", pa.int8()),
    ("players_dealt", pa.int8()), ("board", CARDS), ("deck", CARDS), ("pot", pa.int64()),
    ("pots", pa.list_(POT)), ("showdown", pa.bool_()), ("n_decisions", pa.int16()),
    ("prompt_version", pa.string()), ("record_schema", pa.int16()), ("engine_commit", pa.string()),
    ("payout_anomaly", pa.string()),
])
SEATS = pa.schema([
    ("hand_id", pa.string()), ("session_id", pa.string()), ("table_key", pa.string()), ("day", pa.string()),
    ("seat", pa.int8()), ("player", pa.string()), ("model_requested", pa.string()), ("model_served", pa.string()),
    ("position", pa.string()), ("stack_at_hand_start", pa.int64()), ("blind_posted", pa.int64()),
    ("hole_cards", CARDS), ("contributed", pa.int64()), ("won", pa.int64()), ("net", pa.int64()),
    ("net_bb", pa.float64()), ("all_in_ev_net_bb", pa.float64()), ("showdown", pa.bool_()),
    ("showdown_hand", pa.string()), ("rebought", pa.bool_()),
])
ATTEMPTS = pa.schema([
    ("decision_id", pa.string()), ("attempt", pa.int8()), ("raw_reply", pa.string()), ("reasoning_text", pa.string()),
    ("parsed_action", pa.string()), ("parsed_raise_to", pa.int64()), ("parsed_reason", pa.string()),
    ("stated_action", pa.string()), ("problem_code", pa.string()), ("problem", pa.string()),
    ("finish_reason", pa.string()), ("model_served", pa.string()), ("upstream_provider", pa.string()),
    ("generation_id", pa.string()), ("tokens_in", pa.int64()), ("tokens_out", pa.int64()),
    ("reasoning_tokens", pa.int64()), ("cached_tokens", pa.int64()), ("cost_usd", pa.float64()),
    ("latency_ms", pa.int64()), ("provider_retries", pa.int8()), ("timed_out", pa.bool_()), ("error", pa.string()),
])
PROMPT_VERSIONS = pa.schema([
    ("prompt_version", pa.string()), ("system_prompt", pa.string()), ("temperature", pa.float64()),
    ("max_tokens", pa.int32()), ("reasoning_max_tokens", pa.int32()), ("turn_budget_s", pa.float64()),
    ("retry_limit", pa.int8()), ("first_day", pa.string()), ("last_day", pa.string()), ("hands", pa.int32()),
])
VOIDED = pa.schema([("day", pa.string()), ("voided_hands", pa.int32())])
DAY_TABLES = {"decisions": DECISIONS, "hands": HANDS, "seats": SEATS, "attempts": ATTEMPTS}
TABLES = {**DAY_TABLES, "prompt_versions": PROMPT_VERSIONS, "voided_per_day": VOIDED}


def fingerprint(tables=None):
    tables = TABLES if tables is None else tables
    text = "\n".join(f"{name}\n{schema.to_string(show_schema_metadata=False)}" for name, schema in sorted(tables.items()))
    return hashlib.sha256(text.encode()).hexdigest()[:16]
