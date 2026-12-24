package api

import (
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func from(env map[string]string) func(string) string { return func(k string) string { return env[k] } }

func TestLoadConfig(t *testing.T) {
	c, err := LoadConfig(from(nil))
	want := Config{LLM: client.Client{URL: "http://localhost:5001"}, Storage: store.Config{Dir: "data"}, SiteURL: "https://no-llmit.com", EngineCommit: vcsRevision(), Port: 8080, Tables: defaultTables, DailyCallCap: 5000, Pace: 0.6, OpenHour: 0, CloseHour: 24, WaitlistDailyMax: 5000}
	if err != nil || !reflect.DeepEqual(c, want) {
		t.Errorf("unset: %+v, %v; want %+v", c, err, want)
	}

	c, err = LoadConfig(from(map[string]string{
		"PORT": "8094", "TABLES": "5/10:200, 10/20:200", "DAILY_CALL_CAP": "1", "TABLE_PACE": "0.001",
		"TABLE_OPEN_HOUR": "9", "TABLE_CLOSE_HOUR": "21", "TABLE_TIMEZONE": "America/New_York",
		"WAITLIST_DAILY_MAX": "0", "SUPABASE_URL": "https://x.supabase.co/", "SUPABASE_SERVICE_KEY": "k",
	}))
	if err != nil || c.Port != 8094 || !reflect.DeepEqual(keys(c.Tables), []string{"5-10-200bb", "10-20-200bb"}) ||
		c.DailyCallCap != 1 || c.Pace != 0.001 || c.OpenHour != 9 || c.CloseHour != 21 || c.Zone == nil ||
		c.Zone.String() != "America/New_York" || c.WaitlistDailyMax != 0 {
		t.Errorf("valid: %+v, %v", c, err)
	}

	type bad struct {
		env  map[string]string
		want string
	}
	cases := []bad{
		{map[string]string{"TABLE_OPEN_HOUR": "21", "TABLE_CLOSE_HOUR": "9"}, "TABLE_OPEN_HOUR=21"},
		{map[string]string{"TABLE_OPEN_HOUR": "9"}, "need a TABLE_TIMEZONE"},
		{map[string]string{"TABLE_CLOSE_HOUR": "21"}, "need a TABLE_TIMEZONE"},
		{map[string]string{"SUPABASE_URL": "https://x.supabase.co"}, "SUPABASE_SERVICE_KEY"},
		{map[string]string{"SUPABASE_SERVICE_KEY": "k"}, "SUPABASE_URL"},
	}
	for _, kv := range [][2]string{
		{"PORT", "5k"}, {"PORT", "0"}, {"PORT", "65536"},
		{"DAILY_CALL_CAP", "5k"}, {"DAILY_CALL_CAP", "-1"},
		{"WAITLIST_DAILY_MAX", "1e3"},
		{"TABLE_OPEN_HOUR", "9am"}, {"TABLE_OPEN_HOUR", "24"},
		{"TABLE_CLOSE_HOUR", "0"}, {"TABLE_CLOSE_HOUR", "25"},
		{"TABLE_PACE", "0"}, {"TABLE_PACE", "fast"}, {"TABLE_PACE", "Inf"}, {"TABLE_PACE", "NaN"},
		{"FIXTURE_SEED", "seven"}, {"FIXTURE_SEED", "7.5"}, {"FIXTURE_SEED", "9223372036854775808"},
		{"TABLES", "5/10:abc"}, {"TABLES", " "},
		{"TABLE_TIMEZONE", "Mars/Olympus"},
	} {
		cases = append(cases, bad{map[string]string{kv[0]: kv[1]}, fmt.Sprintf("%s=%q", kv[0], kv[1])})
	}
	for _, c := range cases {
		if _, err := LoadConfig(from(c.env)); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%v: error %v, want it to name %s", c.env, err, c.want)
		}
	}
}

func TestAnAddressOrAFolderIsReadAsItIsSetOrTakesItsDefault(t *testing.T) {
	for _, c := range []struct {
		key  string
		read func(Config) string
		want map[string]string
	}{
		{"LLM_SERVICE_URL", func(c Config) string { return c.LLM.URL }, map[string]string{"": "http://localhost:5001", "http://llm:5001": "http://llm:5001"}},
		{"LLM_SERVICE_TOKEN", func(c Config) string { return c.LLM.Token }, map[string]string{"": "", "s3cret": "s3cret"}},
		{"HAND_LOG_DIR", func(c Config) string { return c.Storage.Dir }, map[string]string{"": "data", "/var/hands": "/var/hands"}},
		{"SITE_URL", func(c Config) string { return c.SiteURL }, map[string]string{"": "https://no-llmit.com", "https://site.example": "https://site.example", "https://site.example/": "https://site.example"}},
		{"FIXTURE_SEED", func(c Config) string { return fmt.Sprint(c.Seed) }, map[string]string{"": "0", "7": "7", "-7": "-7", "9223372036854775807": "9223372036854775807"}},
	} {
		for set, want := range c.want {
			got, err := LoadConfig(from(map[string]string{c.key: set}))
			if err != nil || c.read(got) != want {
				t.Errorf("%s=%q reads as %q, %v; want %q", c.key, set, c.read(got), err, want)
			}
		}
	}
}

func TestTheTwoSupabaseSettingsLoseOnlyTheSlashesAtTheEndOfTheAddress(t *testing.T) {
	for set, want := range map[[2]string][2]string{
		{"", ""}: {"", ""}, {"/", ""}: {"", ""},
		{"https://x.supabase.co", "k"}:    {"https://x.supabase.co", "k"},
		{"https://x.supabase.co/", "k/"}:  {"https://x.supabase.co", "k/"},
		{"https://x.supabase.co//", "k/"}: {"https://x.supabase.co", "k/"},
	} {
		c, err := LoadConfig(from(map[string]string{"SUPABASE_URL": set[0], "SUPABASE_SERVICE_KEY": set[1]}))
		if got := [2]string{c.Storage.SupabaseURL, c.Storage.SupabaseKey}; err != nil || got != want {
			t.Errorf("%q reads as %q, %v; want %q", set, got, err, want)
		}
	}
}

func TestTheREADMEListsEveryVariableThatIsRead(t *testing.T) {
	readme, err := os.ReadFile("../README.md")
	if err != nil {
		t.Fatal(err)
	}
	read := 0
	if _, err := LoadConfig(func(key string) string {
		read++
		if !strings.Contains(string(readme), "`"+key+"`") {
			t.Errorf("the README does not name %s", key)
		}
		return ""
	}); err != nil || read == 0 {
		t.Errorf("%d variables read, %v", read, err)
	}
}
