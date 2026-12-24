import json
import random
import sys

root, corpus_root, requests_file, out_file, seed = sys.argv[1:6]
sys.path.insert(0, root)
sys.path.insert(1, corpus_root)

import decide
import prompts
from providers.openrouter import ProviderError
from schemas import DecisionRequest

LIVE = isinstance(decide.PROBLEM_NO_ACTION if hasattr(decide, "PROBLEM_NO_ACTION") else None, str)

from reply_corpus.second_round import CORPUS
from reply_corpus.third_round import CORPUS3
from reply_corpus.well_formed import CORPUS4

REPLIES = [reply for _, reply, _ in CORPUS + CORPUS3 + CORPUS4]
HARD = [reply for _, reply, _ in CORPUS + CORPUS3]
PIECES = ["BB", "x", " ", "\u00a0", "all-in", "ALL_IN", "REASON:", "ACTION:", "AMOUNT:", "|", "*", "**", ",", ".", "$", "-", "\u2212", "%", "\n", "\n\n", "\r\n",
          "raise", "bet", "call", "fold", "check", "to", "(3x)", "0", "00", "```", "\u200b", "`", "2.", "- ", "> ", "chips", "total", "half pot", "\u2011", "e3", "\x00"]

if LIVE:
    import requests

    def failure(kind):
        return {"read": requests.ReadTimeout("no complete reply"), "connect": requests.ConnectTimeout("no connection in time"), "error": ProviderError("the provider failed")}[kind]
else:
    from providers.openrouter import ProviderConnectTimeout

    def failure(kind):
        return {"read": TimeoutError("no complete reply"), "connect": ProviderConnectTimeout("no connection in time"), "error": ProviderError("the provider failed")}[kind]


def fitting(r, request):
    legal = {a["type"].replace("-", "_"): a for a in request["legal_actions"]}
    sized = legal.get("BET") or legal.get("RAISE")
    sizes = [1, request["to_call"], request["stack"], request["pot"], 2 * request["pot"]]
    if "ALL_IN" in legal:
        sizes += [legal["ALL_IN"].get("amount", 0)] * 3
    if sized:
        low, high = sized["min"], sized["max"]
        sizes += [low, low, high, low - 1, high + 1, r.randint(low, high), r.randint(low, high)]
    size = r.choice(sizes)
    word = r.choice(["fold", "check", "call", "bet", "raise", "raise", "all-in", "raise all-in", "ALL_IN", "Raise to"])
    shown = r.choice([str(size), f"{size:,}", f"${size}", f"{size} chips", f"{size / request['big_blind']:g} BB", "0"])
    return r.choice(["ACTION: {}\nAMOUNT: {}\nREASON: {}", "**ACTION:** {}\n**AMOUNT:** {}\n**REASON:** {}", "ACTION: {} | AMOUNT: {} | REASON: {}", "{}\nAMOUNT: {}\nREASON: {}"]).format(word, shown, r.choice(["Odds.", "Value.", "Pressure on a capped range.\nIt folds often.", ""]))


def spoiled(r, text):
    for _ in range(r.randint(1, 3)):
        at = r.randint(0, len(text))
        what = r.randrange(6)
        if what == 0:
            text = text[:at] + r.choice(PIECES) + text[at:]
        elif what == 1:
            text = text[:at] + text[at + r.randint(1, 4):]
        elif what == 2:
            text = text[:at]
        elif what == 3:
            lines = text.split("\n")
            r.shuffle(lines)
            text = "\n".join(lines)
        elif what == 4:
            text = text + "\n" + r.choice(HARD)
        else:
            text = r.choice(HARD) + "\n" + text
    return text


def answers(r, request):
    out = []
    for _ in range(8):
        p = r.random()
        if p < 0.12:
            out.append(r.choice(["read", "connect", "error"]))
            continue
        raw = fitting(r, request) if p < 0.5 else r.choice(HARD) if p < 0.7 else r.choice(REPLIES)
        if r.random() < 0.4:
            raw = spoiled(r, raw)
        out.append({
            "raw": raw, "reasoning": r.choice([None, "thinking"]), "finish_reason": r.choice(["stop"] * 8 + ["length", "length", None, "content_filter", "error"]),
            "model": "made-up/model", "upstream_provider": "host", "generation_id": "gen-1",
            "tokens_in": r.randint(1, 900), "tokens_out": r.randint(0, 1500), "reasoning_tokens": r.choice([None, 0, 500]), "cached_tokens": r.choice([None, 0, 64]), "cost_usd": r.choice([None, 0.0, 0.0012]),
        })
    return out


def as_sent(answer):
    if not LIVE:
        return dict(answer)
    a = dict(answer)
    a["usage"] = {"prompt_tokens": a.pop("tokens_in"), "completion_tokens": a.pop("tokens_out"), "cost": a.pop("cost_usd")}
    return a


FIELDS = ("attempt", "raw", "reasoning", "parsed", "stated_action", "problem_code", "problem", "finish_reason", "model", "upstream_provider", "generation_id",
          "tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd", "provider_retries", "timed_out", "error")

decide.BACKOFF = (0.0, 0.0)
with open(requests_file, encoding="utf-8") as source, open(out_file, "w", encoding="utf-8") as sink:
    for i, line in enumerate(source):
        plain = json.loads(line)
        for a in plain["legal_actions"]:
            a["type"] = a["type"].replace("-", "_")
        r = random.Random(f"{seed}-{i}")
        script = answers(r, plain)
        sent = []

        def complete(request, messages, timeout):
            sent.append([dict(m) for m in messages])
            answer = script[len(sent) - 1]
            if isinstance(answer, str):
                raise failure(answer)
            return as_sent(answer)

        request = DecisionRequest.model_validate_json(line)
        out = decide.decide(request, complete)
        out = out if isinstance(out, dict) else out.model_dump()
        for a in out["attempts"]:
            if a["parsed"] is not None:
                a["parsed"] = {k: a["parsed"][k] for k in ("action", "amount", "reason")}
        row = {k: out[k] for k in ("action", "amount", "reason", "status", "error", "prompt")}
        row["attempts"] = [{k: a[k] for k in FIELDS} for a in out["attempts"]]
        row["sent"] = sent
        sink.write(json.dumps(row, sort_keys=True) + "\n")
print("live" if LIVE else "new", "version", prompts.prompt_version, "requests", i + 1)
