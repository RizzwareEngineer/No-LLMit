import re
from dataclasses import dataclass

MAX_REPLY = 20_000
MAX_VALUE = 300
MAX_AMOUNT = 2_000_000_000


@dataclass(frozen=True)
class Problem:
    code: str
    text: str


@dataclass(frozen=True)
class Reply:
    action: str | None = None
    amount: int | None = None
    reason: str = ""
    problem: Problem | None = None
    complete: bool = False


NO_ACTION = Problem("no_action", "no ACTION line was found")
ONLY_THE_MOVE = Problem("only_the_move", "the ACTION line must be only the move: fold, check, call, bet, raise or all-in (a bet or raise may carry its size)")
ONE_ACTION = Problem("one_action", "the reply must hold one ACTION line")
TOO_LONG = Problem("too_long", "the reply must be three short lines")
NO_SIZE = Problem("no_size", "a bet or raise needs its size on the AMOUNT line")
ONE_NUMBER = Problem("one_number", "AMOUNT must be one whole number of chips")
NOT_CHIPS = Problem("not_chips", "AMOUNT must be in chips, not big blinds, a multiple or a percentage")
TWO_SIZES = Problem("two_sizes", "ACTION and AMOUNT give two different sizes")

JOINERS = "".join(map(chr, [*range(0x2010, 0x2016), 0x2212, 0x00A0, 0x202F]))
ALL_IN = rf"all[ _\-{JOINERS}]?in"
SIZE = (r"(?P<int>\d{1,3}(?:,\d{3})+|\d+)(?P<frac>\.\d+)?"
        r"(?:[ \t]*[x×*]?[ \t]*(?P<unit>BB'?s?\b|(?:big[ \t-]+)?blinds?\b|x\b|×|%))?")
ANY_NUMBER = r"\$?\d[\d,]*(?:\.\d+)?"
OPEN = rf"[^\w\n+\-{chr(0x2212)}$]*"
NOTE = rf"\((?:[\d,.$%×x \t]|chips?|BBs?|total|{ALL_IN})*\)"
END = rf"(?:[ \t]*(?:chips?|total|in[ \t]+total)\b)*(?:[ \t]*{NOTE})?[^\w\n]*"
LABEL_RE = re.compile(r"[^\w\n]*(?:\d+[.)][ \t]*)?(ACTION|AMOUNT|REASON)[ \t]*:[ \t]*(.*)", re.I)
ACTION_RE = re.compile(
    OPEN + r"(?:"
    rf"(?P<shove>(?:(?:raise|bet)[ \t]+(?:to[ \t]+)?\(?[ \t]*|go(?:ing)?[ \t]+)?{ALL_IN}\b\)?)(?:[ \t]+(?:for|to|of)\b)?(?:[ \t:=]*{ANY_NUMBER})?"
    rf"|(?P<call>call)\b(?:[ \t]+(?:(?:the|his|her|this|that)[ \t]+)?{ALL_IN}\b)?(?:[ \t:=]*{ANY_NUMBER})?"
    r"|(?P<passive>fold|check)\b(?:[ \t:=]*\$?0\b)?"
    rf"|(?P<sized>bet|raise)\b(?:[ \t:=]*(?:to\b[ \t]*)?\$?{SIZE})?"
    r")" + END, re.I)
AMOUNT_RE = re.compile(OPEN + r"(?:(?:raise|bet)[ \t]+)?(?:to[ \t]+)?\$?" + SIZE + END, re.I)
AMOUNT_ALL_IN_RE = re.compile(OPEN + ALL_IN + r"\b" + END, re.I)
INLINE_REASON_RE = re.compile(r"\bREASON[ \t]*:", re.I)
INLINE_AMOUNT_RE = re.compile(r"\bAMOUNT[ \t]*:", re.I)

INVISIBLE = {0: None, 0xFEFF: None, 0x200B: None, 0x200C: None, 0x200D: None, 0x2060: None, 0xA0: " ", 0x202F: " ", 0x3000: " "}


def strip_markdown(text: str) -> str:
    def emphasis(m: re.Match) -> str:
        between_digits = m.start() > 0 and text[m.start() - 1].isdigit() and text[m.end():m.end() + 1].isdigit()
        return m.group(0) if between_digits and "*" in m.group(0) else ""

    text = text.translate(INVISIBLE)
    text = re.sub(r"<br[ \t]*/?>", "\n", text, flags=re.I)
    text = re.sub(r"^```\w*[ \t]*$", "", text, flags=re.M)
    text = re.sub(r"[*_`#]+", emphasis, text)
    return re.sub(r"^[ \t]*[-•][ \t]+", "", text, flags=re.M)


def _move(said: str) -> tuple[str, re.Match] | None:
    m = ACTION_RE.fullmatch(said) if len(said) <= MAX_VALUE else None
    if not m:
        return None
    if m.group("shove"):
        return "ALL_IN", m
    if m.group("call"):
        return "CALL", m
    return (m.group("passive").upper() if m.group("passive") else "RAISE"), m


def _size(m: re.Match) -> int | Problem:
    digits = m.group("int").replace(",", "")
    if m.group("unit"):
        return NOT_CHIPS
    if not re.fullmatch(r"(?:\.0{1,2})?", m.group("frac") or ""):
        return ONE_NUMBER
    return int(digits) if len(digits) <= 15 else MAX_AMOUNT


def _text(lines: list[str], field: tuple[str, str, int]) -> str:
    _, value, at = field
    if not value.strip():
        value = next((line for line in lines[at + 1:] if line.strip()), "")
        if LABEL_RE.match(value):
            return ""
    return value


def _reason_lines(lines: list[str], at: int) -> list[int]:
    out = []
    for i in range(at + 1, len(lines)):
        if not lines[i].strip() or LABEL_RE.match(lines[i]):
            break
        out.append(i)
    return out


def parse_response(text: str) -> Reply:
    if len(text) > MAX_REPLY:
        return Reply(problem=TOO_LONG)
    lines = strip_markdown(text).splitlines()
    fields = [(m.group(1).upper(), m.group(2), i) for i, line in enumerate(lines) if (m := LABEL_RE.match(line))]
    actions = [f for f in fields if f[0] == "ACTION"]
    amounts: list[str] = []
    reason, reason_at = "", None

    if actions:
        values = []
        for f in actions:
            said = _text(lines, f)
            inline_reason = None
            if m := INLINE_REASON_RE.search(said):
                said, inline_reason = said[:m.start()], said[m.end():].strip()
            inline_amount = None
            if m := INLINE_AMOUNT_RE.search(said):
                said, inline_amount = said[:m.start()], said[m.end():]
            values.append((said, inline_amount, inline_reason))
        moves = [_move(v[0]) for v in values]
        if len({(mv[0], mv[1].group("int")) if mv else v[0].strip().lower() for mv, v in zip(moves, values)}) > 1:
            return Reply(problem=ONE_ACTION)
        move, (_, inline_amount, inline_reason), at = moves[-1], values[-1], actions[-1][2]
        if inline_amount is not None:
            amounts.append(inline_amount)
        own = [f for f in fields if f[2] > at]
        if len(actions) == 1:
            own += [f for f in fields if f[2] < at and f[0] not in {g[0] for g in own}]
        if inline_reason is not None:
            reason, reason_at = inline_reason, at
    else:
        at = next((i for i, line in enumerate(lines) if line.strip()), 0)
        move = _move(lines[at]) if lines else None
        own = fields
        accounted = {at} | {f[2] for f in fields} | {i for f in fields if f[0] == "REASON" for i in _reason_lines(lines, f[2])}
        if any(line.strip() and i not in accounted for i, line in enumerate(lines)):
            move = None
    if not move:
        return Reply(problem=ONLY_THE_MOVE if actions else NO_ACTION)
    action, said = move

    for f in own:
        value = _text(lines, f)
        if f[0] == "AMOUNT":
            if m := INLINE_REASON_RE.search(value):
                value, tail = value[:m.start()], value[m.end():].strip()
                if reason_at is None:
                    reason, reason_at = tail, f[2]
            amounts.append(value)
        elif f[0] == "REASON" and reason_at is None:
            reason = "\n".join([f[1]] + [lines[i] for i in _reason_lines(lines, f[2])]).strip()
            reason_at = f[2]
    complete = reason_at is not None and reason_at >= at and not any(f[2] > reason_at for f in fields)

    amounts = [a for a in amounts if a.strip()]
    amount, size_problem = 0, None
    if action == "RAISE":
        sizes, problems, shove = [], [], False
        if said.group("int"):
            sizes.append(_size(said))
        for value in amounts:
            if len(value) > MAX_VALUE:
                problems.append(ONE_NUMBER)
            elif AMOUNT_ALL_IN_RE.fullmatch(value):
                shove = True
            elif stated := AMOUNT_RE.fullmatch(value):
                sizes.append(_size(stated))
            else:
                problems.append(ONE_NUMBER)
        problems += [s for s in sizes if isinstance(s, Problem)]
        chips = {s for s in sizes if not isinstance(s, Problem)}
        if problems:
            size_problem = problems[0]
        elif shove and not chips:
            action = "ALL_IN"
        elif shove or len(chips) > 1:
            size_problem = TWO_SIZES
        elif not chips:
            size_problem = NO_SIZE
        else:
            amount = min(chips.pop(), MAX_AMOUNT)
    return Reply(action, None if size_problem else amount, reason, size_problem, complete)
