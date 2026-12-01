package main

import (
	"log"
	"os"
	"strconv"
	_ "time/tzdata"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
)

func main() {
	port := 8080
	if portStr := os.Getenv("PORT"); portStr != "" {
		if p, err := strconv.Atoi(portStr); err == nil {
			port = p
		}
	}

	if err := (&api.Server{}).Start(port); err != nil {
		log.Fatalf("Server error: %v", err)
	}
}
