package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"
	_ "time/tzdata"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
)

func main() {
	cfg, err := api.LoadConfig(os.Getenv)
	if err != nil {
		log.Fatalf("Invalid settings:\n%v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	go func() {
		<-ctx.Done()
		stop()
	}()
	if err := (&api.Server{}).Start(ctx, cfg); err != nil {
		log.Fatalf("Server error: %v", err)
	}
}
