package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"
	_ "time/tzdata"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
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
	models := client.New(cfg.LLMServiceURL, cfg.LLMServiceToken)
	saved := store.Open(cfg.SupabaseURL, cfg.SupabaseKey, cfg.HandLogDir)
	if err := api.NewServer(cfg, models, saved).Start(ctx); err != nil {
		log.Fatalf("Server error: %v", err)
	}
}
