package api

import (
	"os"
	"strconv"
	"strings"
	"testing"
)

const webContractPath = "../../web/src/lib/contract.ts"

func TestTheWebContractIsTheOneGeneratedFromTheGoStructs(t *testing.T) {
	want, err := WebContract(".")
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(webContractPath)
	if err != nil {
		t.Fatalf("%v: run go generate ./api from engine/", err)
	}
	if string(got) != want {
		t.Fatalf("web/src/lib/contract.ts differs from the Go stream structs: run go generate ./api from engine/\n%s", firstDifference(string(got), want))
	}
}

func TestTheContractNamesEveryMessageTypeAndNoticeKind(t *testing.T) {
	ts, err := WebContract(".")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range []MessageType{MsgGameState, MsgHandStart, MsgLLMThinking, MsgLLMAction, MsgButtonCard, MsgButtonWinner, MsgTableNotice, MsgSnapshot, MsgStats, MsgTableStats} {
		if !strings.Contains(ts, "'"+string(m)+"'") {
			t.Errorf("message type %q is missing from the contract", m)
		}
	}
	for _, k := range []NoticeKind{NoticeClosed, NoticeCap, NoticeOutage, NoticeSaving} {
		if !strings.Contains(ts, "'"+string(k)+"'") {
			t.Errorf("notice kind %q is missing from the contract", k)
		}
	}
}

func firstDifference(got, want string) string {
	g, w := strings.Split(got, "\n"), strings.Split(want, "\n")
	for i := 0; i < max(len(g), len(w)); i++ {
		var gl, wl string
		if i < len(g) {
			gl = g[i]
		}
		if i < len(w) {
			wl = w[i]
		}
		if gl != wl {
			return "line " + strconv.Itoa(i+1) + ":\n  file:      " + gl + "\n  generated: " + wl
		}
	}
	return ""
}
