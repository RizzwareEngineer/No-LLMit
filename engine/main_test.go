package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func standInForTheModels(t *testing.T) *httptest.Server {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Bearer model-token" {
			t.Errorf("%s came to the model service with %q", r.URL.Path, got)
		}
		switch r.URL.Path {
		case "/models":
			io.WriteString(w, `{"seated":["A","B","C"],"turn_budget_s":7,"requests_per_turn":2}`)
		case "/decide":
			io.WriteString(w, `{"action":"FOLD","amount":0,"status":"ok","prompt_version":"v1","provider":"test","attempts":[]}`)
		default:
			io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(service.Close)
	return service
}

func freePort(t *testing.T) string {
	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer free.Close()
	return fmt.Sprint(free.Addr().(*net.TCPAddr).Port)
}

func playUntil(t *testing.T, settings map[string]string, saved <-chan struct{}) {
	t.Helper()
	settings["LLM_SERVICE_URL"], settings["LLM_SERVICE_TOKEN"] = standInForTheModels(t).URL, "model-token"
	settings["PORT"], settings["TABLES"], settings["TABLE_PACE"] = freePort(t), "5/10:100", "0.000001"
	cfg, err := api.LoadConfig(func(key string) string { return settings[key] })
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	stopped := make(chan error, 1)
	go func() { stopped <- newServer(cfg).Start(ctx) }()

	visitor := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}
	get := func(path string) *http.Response {
		for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
			resp, err := visitor.Get("http://127.0.0.1:" + settings["PORT"] + path)
			if err == nil && resp.StatusCode == http.StatusOK {
				return resp
			}
			if time.Now().After(deadline) {
				t.Fatalf("%s at the port of the settings: %v, %v", path, resp, err)
			}
		}
	}
	get("/health").Body.Close()
	viewer := get("/live")
	defer viewer.Body.Close()
	select {
	case <-saved:
	case <-time.After(10 * time.Second):
		t.Fatal("no hand saved in 10 s")
	}
	stop()
	select {
	case err := <-stopped:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(3 * time.Second):
		t.Error("with a viewer on the stream the engine did not stop in 3 s")
	}
}

func TestTheEngineSavesToTheFolderOfItsSettings(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "hands")
	saved := make(chan struct{})
	go func() {
		defer close(saved)
		for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
			if raw, _ := os.ReadFile(filepath.Join(dir, "hands.jsonl")); strings.Contains(string(raw), "\n") {
				return
			}
		}
	}()
	playUntil(t, map[string]string{"HAND_LOG_DIR": dir}, saved)
	raw, err := os.ReadFile(filepath.Join(dir, "hands.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	first, _, _ := strings.Cut(string(raw), "\n")
	if h, err := history.ReadHand([]byte(first)); err != nil || h.TableKey != "5-10-100bb" || h.Config.Provider != "test" {
		t.Errorf("the first hand in the folder is %+v, %v", h, err)
	}
}

func TestTheEngineSavesToTheDatabaseOfItsSettings(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "hands")
	saved := make(chan struct{}, 1)
	database := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if key, bearer := r.Header.Get("apikey"), r.Header.Get("Authorization"); key != "database-key" || bearer != "Bearer database-key" {
			t.Errorf("%s came to the database with %q and %q", r.URL.Path, key, bearer)
		}
		if r.URL.Path != "/rest/v1/rpc/save_hand" {
			io.WriteString(w, `[]`)
			return
		}
		var sent struct {
			Hand history.HandRecord `json:"p_hand"`
		}
		if err := json.NewDecoder(r.Body).Decode(&sent); err != nil || sent.Hand.TableKey != "5-10-100bb" {
			t.Errorf("save_hand got %+v, %v", sent.Hand, err)
		}
		select {
		case saved <- struct{}{}:
		default:
		}
	}))
	defer database.Close()
	playUntil(t, map[string]string{"SUPABASE_URL": database.URL, "SUPABASE_SERVICE_KEY": "database-key", "HAND_LOG_DIR": dir}, saved)
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Errorf("with a database the folder was made: %v", err)
	}
}
