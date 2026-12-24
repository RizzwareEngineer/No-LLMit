package api

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

type Config struct {
	LLM              client.Client
	Storage          store.Config
	EngineCommit     string
	Seed             int64
	Port             int
	Tables           []tableConfig
	DailyCallCap     int
	Pace             float64
	OpenHour         int
	CloseHour        int
	Zone             *time.Location
	WaitlistDailyMax int
	SiteURL          string
}

const defaultWaitlistDailyMax = 5000

func LoadConfig(getenv func(string) string) (Config, error) {
	c := Config{
		LLM: client.Client{
			URL:   cmp.Or(getenv("LLM_SERVICE_URL"), "http://localhost:5001"),
			Token: getenv("LLM_SERVICE_TOKEN"),
		},
		Storage: store.Config{
			SupabaseURL: strings.TrimRight(getenv("SUPABASE_URL"), "/"),
			SupabaseKey: getenv("SUPABASE_SERVICE_KEY"),
			Dir:         cmp.Or(getenv("HAND_LOG_DIR"), "data"),
		},
		EngineCommit:     buildCommit(getenv),
		Port:             8080,
		Tables:           defaultTables,
		DailyCallCap:     defaultDailyCallCap,
		Pace:             0.6,
		OpenHour:         0,
		CloseHour:        24,
		WaitlistDailyMax: defaultWaitlistDailyMax,
		SiteURL:          strings.TrimSuffix(cmp.Or(getenv("SITE_URL"), "https://no-llmit.com"), "/"),
	}
	var errs []error
	bad := func(key, v, want string) { errs = append(errs, fmt.Errorf("%s=%q: %s", key, v, want)) }
	whole := func(key string, dst *int, lo, hi int) {
		v := getenv(key)
		if v == "" {
			return
		}
		n, err := strconv.Atoi(v)
		if err != nil || n < lo || n > hi {
			bad(key, v, fmt.Sprintf("want a whole number from %d to %d", lo, hi))
			return
		}
		*dst = n
	}

	whole("PORT", &c.Port, 1, 65535)
	whole("DAILY_CALL_CAP", &c.DailyCallCap, 0, math.MaxInt)
	whole("WAITLIST_DAILY_MAX", &c.WaitlistDailyMax, 0, math.MaxInt)
	whole("TABLE_OPEN_HOUR", &c.OpenHour, 0, 23)
	whole("TABLE_CLOSE_HOUR", &c.CloseHour, 1, 24)
	if c.OpenHour >= c.CloseHour {
		errs = append(errs, fmt.Errorf("TABLE_OPEN_HOUR=%d must be before TABLE_CLOSE_HOUR=%d", c.OpenHour, c.CloseHour))
	}
	if v := getenv("TABLE_PACE"); v != "" {
		p, err := strconv.ParseFloat(v, 64)
		if err != nil || !(p > 0) || math.IsInf(p, 1) {
			bad("TABLE_PACE", v, "want a number above 0")
		} else {
			c.Pace = p
		}
	}
	if v := getenv("FIXTURE_SEED"); v != "" {
		seed, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			bad("FIXTURE_SEED", v, "want a whole number")
		}
		c.Seed = seed
	}
	if v := getenv("TABLES"); v != "" {
		tables, err := parseTables(v)
		if err != nil {
			bad("TABLES", v, err.Error())
		} else {
			c.Tables = tables
		}
	}
	if v := getenv("TABLE_TIMEZONE"); v != "" {
		zone, err := time.LoadLocation(v)
		if err != nil {
			bad("TABLE_TIMEZONE", v, "want a time zone name such as America/Los_Angeles")
		} else {
			c.Zone = zone
		}
	} else if c.OpenHour != 0 || c.CloseHour != 24 {
		errs = append(errs, fmt.Errorf("TABLE_OPEN_HOUR=%d and TABLE_CLOSE_HOUR=%d need a TABLE_TIMEZONE", c.OpenHour, c.CloseHour))
	}
	if (c.Storage.SupabaseURL == "") != (c.Storage.SupabaseKey == "") {
		errs = append(errs, errors.New("SUPABASE_URL and SUPABASE_SERVICE_KEY: set both to save hands to Supabase, or neither to save them to files"))
	}
	return c, errors.Join(errs...)
}

var engineCommit string

func buildCommit(getenv func(string) string) string {
	if v := cmp.Or(engineCommit, getenv("ENGINE_COMMIT"), getenv("RAILWAY_GIT_COMMIT_SHA")); v != "" {
		return v
	}
	return vcsRevision()
}

func vcsRevision() string {
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, s := range info.Settings {
			if s.Key == "vcs.revision" {
				return s.Value
			}
		}
	}
	return ""
}
