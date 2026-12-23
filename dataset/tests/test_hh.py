import hh
from conftest import FIX, saved_record
from replay import replay

SIDE_POT = "a_side_pot_and_a_fold_on_every_street"


def test_the_whole_text_of_a_hand_with_a_side_pot_a_returned_bet_and_a_fold_on_every_street():
    hand = saved_record(SIDE_POT)["p_hand"]
    assert hh.render(hand, replay(hand)) + "\n" == (FIX / f"{SIDE_POT}.txt").read_text()
