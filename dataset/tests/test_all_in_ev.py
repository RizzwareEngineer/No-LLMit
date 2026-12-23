import json
from collections import defaultdict

import pytest

from conftest import FIX, read


def test_the_dataset_all_in_ev_sums_to_what_the_engine_reports_on_the_same_hands(exported):
    out, _, _ = exported
    board = json.loads((FIX / "engine_stats.json").read_text())
    ev, net, n = defaultdict(float), defaultdict(float), defaultdict(int)
    for s in read(out, "seats"):
        ev[s["player"]] += s["all_in_ev_net_bb"]
        net[s["player"]] += s["net_bb"]
        n[s["player"]] += 1
    assert set(board) == set(n)
    differs = 0
    for name, r in board.items():
        assert n[name] == r["hands"], name
        assert 100 * ev[name] / n[name] == pytest.approx(r["aiev_bb100"], abs=1e-9), name
        assert 100 * net[name] / n[name] == pytest.approx(r["bb100"], abs=1e-9), name
        differs += abs(r["aiev_bb100"] - r["bb100"]) > 1e-6
    assert differs >= 3
