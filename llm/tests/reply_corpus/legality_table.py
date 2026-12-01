def R(n):
    return ("R", n)


F, X, C, A, N = "F", "X", "C", "A", "N"

VALID = [
    ("fold", "facing a bet", "ACTION: fold\nAMOUNT: 0\nREASON: Dominated by his value range.", F, ("FOLD", 0)),
    ("call", "facing a bet", "ACTION: call\nAMOUNT: 0\nREASON: Getting 3.5 to 1 with two overcards.", C, ("CALL", 0)),
    ("call with the chips to call as its amount", "facing a bet", "ACTION: call\nAMOUNT: 100\nREASON: The price is fine.", C, ("CALL", 0)),
    ("raise to the minimum", "facing a bet", "ACTION: raise\nAMOUNT: 200\nREASON: Min-raise for a cheap read.", R(200), ("RAISE", 200)),
    ("raise to a size inside the range", "facing a bet", "ACTION: raise\nAMOUNT: 575\nREASON: Value from worse queens.", R(575), ("RAISE", 575)),
    ("raise to the maximum", "facing a bet", "ACTION: raise\nAMOUNT: 1130\nREASON: Everything in for value.", R(1130), ("RAISE", 1130)),
    ("raise with a thousands comma", "facing a bet", "ACTION: raise\nAMOUNT: 1,000\nREASON: Near-pot raise.", R(1000), ("RAISE", 1000)),
    ("raise with the size on the action line", "facing a bet", "ACTION: raise to 450\nREASON: Charge the draws.", R(450), ("RAISE", 450)),
    ("raise with a dollar sign", "facing a bet", "ACTION: raise\nAMOUNT: $820\nREASON: Polar sizing.", R(820), ("RAISE", 820)),
    ("all-in with a hyphen", "facing a bet", "ACTION: all-in\nAMOUNT: 0\nREASON: Nut flush draw plus overs.", A, ("ALL_IN", 0)),
    ("all-in in the engines spelling with its total", "facing a bet", "ACTION: ALL_IN\nAMOUNT: 1130\nREASON: Fold equity.", A, ("ALL_IN", 0)),
    ("upper case move", "facing a bet", "ACTION: CALL\nAMOUNT: 0\nREASON: BLOCKERS TO HIS VALUE.", C, ("CALL", 0)),
    ("title case labels", "facing a bet", "Action: Raise\nAmount: 640\nReason: Thin value.", R(640), ("RAISE", 640)),
    ("bold labels", "facing a bet", "**ACTION:** fold\n**AMOUNT:** 0\n**REASON:** Too weak for this line.", F, ("FOLD", 0)),
    ("one line with pipes", "facing a bet", "ACTION: call | AMOUNT: 0 | REASON: Odds against a probe.", C, ("CALL", 0)),
    ("windows line endings", "facing a bet", "ACTION: fold\r\nAMOUNT: 0\r\nREASON: Out of position and behind.\r\n", F, ("FOLD", 0)),
    ("check", "nothing to call", "ACTION: check\nAMOUNT: 0\nREASON: Keep the pot small.", X, ("CHECK", 0)),
    ("lower case check", "nothing to call", "action: check\namount: 0\nreason: free card", X, ("CHECK", 0)),
    ("bet the minimum", "nothing to call", "ACTION: bet\nAMOUNT: 10\nREASON: Small probe.", R(10), ("RAISE", 10)),
    ("bet the maximum", "nothing to call", "ACTION: bet\nAMOUNT: 1930\nREASON: Overbet jam.", R(1930), ("RAISE", 1930)),
    ("bet with a chips suffix", "nothing to call", "ACTION: bet\nAMOUNT: 115 chips\nREASON: Two thirds of the pot.", R(115), ("RAISE", 115)),
    ("fold when checking is free", "nothing to call", "ACTION: fold\nAMOUNT: 0\nREASON: Giving up the hand.", F, ("FOLD", 0)),
    ("all in with a space", "nothing to call", "ACTION: all in\nAMOUNT: 0\nREASON: Max pressure on a wet board.", A, ("ALL_IN", 0)),
    ("call when the bet covers the stack", "covered", "ACTION: call\nAMOUNT: 60\nREASON: Queens are good enough.", C, ("CALL", 0)),
    ("raise to the all-in total when only the all-in raise is legal", "only the all-in raise", "ACTION: raise\nAMOUNT: 150\nREASON: Jam it.", R(150), ("ALL_IN", 150)),
]

INVALID = [
    ("garbage", "facing a bet", "asdf qwerty zxcv", N, "unparseable", "no ACTION line was found"),
    ("prose without labels", "facing a bet", "I think calling is right here given the odds.", N, "unparseable", "no ACTION line was found"),
    ("a lone dash", "facing a bet", "---", N, "unparseable", "no ACTION line was found"),
    ("two action lines that differ", "facing a bet", "ACTION: call\nAMOUNT: 0\nREASON: Odds.\nACTION: fold\nREASON: Wait, no.", N, "unparseable", "the reply must hold one ACTION line"),
    ("two moves on one action line", "facing a bet", "ACTION: call or fold\nAMOUNT: 0\nREASON: Either.", N, "unparseable", "the ACTION line must be only the move"),
    ("a word that is no move", "facing a bet", "ACTION: limp\nAMOUNT: 0\nREASON: Cheap.", N, "unparseable", "the ACTION line must be only the move"),
    ("raise one chip above the maximum", "facing a bet", "ACTION: raise\nAMOUNT: 1131\nREASON: Everything and more.", R(1131), "illegal", "raise to 1,131 is above the maximum 1,130"),
    ("raise one chip below the minimum", "facing a bet", "ACTION: raise\nAMOUNT: 199\nREASON: Small.", R(199), "illegal", "raise to 199 is below the minimum 200"),
    ("raise without an amount", "facing a bet", "ACTION: raise\nREASON: Value.", N, "illegal", "a bet or raise needs its size on the AMOUNT line"),
    ("raise to zero", "facing a bet", "ACTION: raise\nAMOUNT: 0\nREASON: Value.", R(0), "illegal", "raise to 0 is below the minimum 200"),
    ("raise to a negative amount", "facing a bet", "ACTION: raise\nAMOUNT: -450\nREASON: Value.", N, "illegal", "AMOUNT must be one whole number of chips"),
    ("raise to a word", "facing a bet", "ACTION: raise\nAMOUNT: lots\nREASON: Value.", N, "illegal", "AMOUNT must be one whole number of chips"),
    ("raise to a decimal", "facing a bet", "ACTION: raise\nAMOUNT: 450.5\nREASON: Value.", N, "illegal", "AMOUNT must be one whole number of chips"),
    ("check facing a bet", "facing a bet", "ACTION: check\nAMOUNT: 0\nREASON: Free card please.", X, "illegal", "there is 100 to call, so check is not legal"),
    ("call with nothing to call", "nothing to call", "ACTION: call\nAMOUNT: 0\nREASON: Keep him honest.", C, "illegal", "there is nothing to call"),
    ("bet one chip above the maximum", "nothing to call", "ACTION: bet\nAMOUNT: 1931\nREASON: Overbet.", R(1931), "illegal", "bet 1,931 is above the maximum 1,930"),
    ("bet one chip below the minimum", "nothing to call", "ACTION: bet\nAMOUNT: 9\nREASON: Tiny.", R(9), "illegal", "bet 9 is below the minimum 10"),
    ("raise when no raise is legal", "no raise", "ACTION: raise\nAMOUNT: 300\nREASON: Squeeze.", R(300), "illegal", "no bet or raise is legal here"),
    ("all-in when no all-in is legal", "no raise", "ACTION: all-in\nAMOUNT: 0\nREASON: Ship it.", A, "illegal", "all-in is not legal here"),
    ("raise above the all-in when only the all-in raise is legal", "only the all-in raise", "ACTION: raise\nAMOUNT: 151\nREASON: Jam.", R(151), "illegal", "the only bet or raise here is all-in 150"),
]

CORPUS5 = [("table", reply, intent) for _, _, reply, intent, *_ in VALID + INVALID]
