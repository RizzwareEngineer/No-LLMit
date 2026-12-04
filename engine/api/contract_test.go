package api

import (
	"os"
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
		t.Fatal("web/src/lib/contract.ts differs from the Go stream structs: run go generate ./api from engine/")
	}
}
