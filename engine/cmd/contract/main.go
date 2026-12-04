package main

import (
	"log"
	"os"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
)

func main() {
	ts, err := api.WebContract(".")
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile("../../web/src/lib/contract.ts", []byte(ts), 0o644); err != nil {
		log.Fatal(err)
	}
}
