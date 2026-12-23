import hh
from conftest import saved_record
from replay import replay

SIDE_POT_TEXT = """\
PokerStars Hand #4259196470000005:  Hold'em No Limit (5/10) - 2026/12/03 7:00:00 ET
Table 'tbl_5c4e2a7f91d03b68' 9-max (Play Money) Seat #1 is the button
Seat 1: A (1000 in chips)
Seat 2: B (1000 in chips)
Seat 3: C (1000 in chips)
Seat 4: D (120 in chips)
Seat 5: E (1000 in chips)
Seat 6: F (400 in chips)
Seat 7: G (1000 in chips)
B: posts small blind 5
C: posts big blind 10
*** HOLE CARDS ***
Dealt to A [Th 3h]
Dealt to B [Jh 4d]
Dealt to C [As 2d]
Dealt to D [Qs 9d]
Dealt to E [Td 4c]
Dealt to F [Ts Kh]
Dealt to G [Qc Qd]
D: raises 20 to 30
E: calls 30
F: calls 30
G: calls 30
A: calls 30
B: calls 25
C: folds
*** FLOP *** [8s 2s Jd]
B: checks
D: bets 90 and is all-in
E: calls 90
F: calls 90
G: calls 90
A: calls 90
B: folds
*** TURN *** [8s 2s Jd] [9h]
E: bets 100
F: calls 100
G: calls 100
A: folds
*** RIVER *** [8s 2s Jd 9h] [Js]
E: bets 300
F: calls 180 and is all-in
G: folds
Uncalled bet (120) returned to E
*** SHOW DOWN ***
D: shows [Qs 9d]
E: shows [Td 4c]
F: shows [Ts Kh]
F collected 660 from pot
D collected 640 from pot
*** SUMMARY ***
Total pot 1300 | Rake 0
Board [8s 2s Jd 9h Js]
Seat 1: A (button) folded on the Turn
Seat 2: B (small blind) folded on the Flop
Seat 3: C (big blind) folded before Flop
Seat 4: D showed [Qs 9d] and won (640)
Seat 5: E showed [Td 4c] and lost
Seat 6: F showed [Ts Kh] and won (660)
Seat 7: G folded on the River
"""


def test_the_whole_text_of_a_hand_with_a_side_pot_a_returned_bet_and_a_fold_on_every_street():
    hand = saved_record("a_side_pot_and_a_fold_on_every_street")["p_hand"]
    assert hh.render(hand, replay(hand)) + "\n" == SIDE_POT_TEXT
