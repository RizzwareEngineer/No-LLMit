package main

import (
	"flag"
	"log"
	"os"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
)

func main() {
	pkg := flag.String("pkg", ".", "the engine/api directory")
	out := flag.String("out", "../../web/src/lib/contract.ts", "the TypeScript file to write")
	flag.Parse()
	ts, err := api.WebContract(*pkg)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(*out, []byte(ts), 0o644); err != nil {
		log.Fatal(err)
	}
}
