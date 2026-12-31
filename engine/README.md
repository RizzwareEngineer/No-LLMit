# Engine

The Go server that runs the poker tables, asks the LLM service for every move and streams the play to viewers.

## How it works

- `Server.Start` (`api/server.go`) builds one `Table` per entry in `TABLES`. Default (`defaultTables` in `api/defaults.go`): blinds 1/2, 5/10, 25/50 and 100/200, 200 bb deep, of which only 5/10 runs. A table that does not run (`Off`) never deals, seats nobody and calls no model; the stream and `/api/usage` mark it `off` so the site shows it greyed.
- The tables share one `floor`: the daily call cap, the opening hours and the pace.
- At boot the engine asks the LLM service (`GET /models`) who is seated, how long a turn may last and the most calls it may take. It retries until the service answers with all three. Every running table seats the same nine models, rotated by table index.
- Then it counts today's calls again from the saved hands, for the day and for each table (`restoreCalls` in `api/floor.go`). No table starts until the hands could be read; it tries again every 15 seconds. `/api/usage` shows 0 until then. A call belongs to the UTC day on which its turn began.
- Each table runs its own goroutine (`table.go`). A turn starts only when the cap leaves room for the most calls it may take (`requests_per_turn` of the LLM service, which asks again after an unreadable or illegal reply and after a provider failure). It posts the game state to the LLM service (`POST /decide`). It checks the move again and applies it.
- After every step the table hands its whole row (`TablePayload` in `messages.go`) to the `hub` (`stream.go`), which keeps the newest row of each table and packs it once for all viewers. `GET /live` (Server-Sent Events) sends a viewer every table and the stats, then each row that changes. Every update carries the engine's time, `now`, and every moment in a row is the engine's time. A viewer who comes back with the id of the last update it got receives only what changed since. A stream closes after 10 to 14 minutes, and the page reopens it.
- A finished hand is saved before the next one starts (`save.go`). `store.Open` (package `store/`) decides once, for hands, stats and the waitlist, between Supabase and files. With Supabase set, the `save_hand` database function writes the hand and its prompts. Without it, they are appended to `hands.jsonl` and `prompts.jsonl` in `HAND_LOG_DIR`. Hands from the mock provider are not sent to Supabase.
- A hand without one playable reply in which a call failed or timed out is voided: it is not saved, and stacks and button are restored.
- On SIGTERM or SIGINT the engine closes the streams, deals no new hand and finishes the save of a hand that has already ended, then exits. A save waiting for its next try is tried once more at once; so is one whose running try fails. If that last try fails too, the log names the hand. A hand that ends after the signal is not saved. `drainingSeconds` in `railway.json` gives it the time.
- Stats (`stats.go`, package `stats/`) are computed from the saved hands: all tables combined, and each table. They are sent on the stream: the full stats to a new viewer, then the changes after each hand. `/api/stats/timeline` serves how they built up hand by hand.

## HTTP routes

- `/live`: the live stream.
- `/health`: `{"status":"ok"}`.
- `/api/stats/timeline`: the timeline of the stats, all time.
- `/api/usage`: calls today, cap, opening hours, open streams, and the LLM service's provider and spend.
- `/api/waitlist`: `GET` returns the count, `POST {"email": ...}` adds an address to the dataset waitlist (package `waitlist/`). It takes five tries an hour from one visitor. Here and on the stream a visitor is the `X-Real-IP` that the host sets; without that header nobody is limited.

## Environment

See `.env.example`. The engine reads the process environment, not that file, once at start (`api/config.go`). An unset or empty variable takes its default. A set but invalid value stops the engine at start with an error that names the variable.

- `PORT`: listen port, 1 to 65535. Default 8080.
- `TABLES`: tables as `SB/BB:DEPTH`, depth in big blinds, comma-separated, for example `1/2:100,5/10:200`. Spaces are ignored. The small blind must be below the big blind, the depth at least 1, and no table may be listed twice. Every table listed runs. Unset means the defaults above: only 5/10 runs.
- `LLM_SERVICE_URL`, `LLM_SERVICE_TOKEN`: address of the LLM service and the bearer token sent to it.
- `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`: store hands, stats and the waitlist in Supabase. Set both or neither.
- `HAND_LOG_DIR`: where hands go without Supabase. Default `data`.
- `DAILY_CALL_CAP`: model calls per UTC day for all tables together. Every request to the provider counts, also one that the LLM service repeats because the provider failed. A turn without an answer from the LLM service counts as the most calls it may take. More than the limit can still go out: at midnight UTC up to 6 calls a running table, and during a deploy whatever one engine plays that the other does not see. Each stop also forgets the calls of the hand in progress on each running table (about 17 turns of up to 6 calls), of all hands voided in an outage that day, and of hands saved with another schema. A whole number, 0 or more. Default 5000. Below the most calls of one turn (6) no turn can start.
- `TABLE_PACE`: multiplier on every pause, a number above 0. Default 0.6. It is read once at start. For another speed, start with it: `TABLE_PACE=0.2 go run .` here, or `TABLE_PACE=0.2 scripts/dev.sh` from the root for the whole app.
- `TABLE_OPEN_HOUR`, `TABLE_CLOSE_HOUR`, `TABLE_TIMEZONE`: daily opening hours. The open hour is 0 to 23 (default 0), the close hour 1 to 24 (default 24), and the open hour must be before the close hour. The timezone is a name such as `America/Los_Angeles`. Other hours than 0 to 24 need a timezone: without one the engine does not start.
- `WAITLIST_DAILY_MAX`: new waitlist rows per UTC day, 0 or more. Default 5000.
- `SITE_URL`: the site origin the waitlist accepts requests from. Default `https://no-llmit.com`.
- `ENGINE_COMMIT`, `RAILWAY_GIT_COMMIT_SHA`: the commit saved with each hand. The one built in with the Docker image comes first, then these two in this order, then the one Go notes when it builds in a git checkout.
- `FIXTURE_SEED`: a whole number that fixes the button draw and every deck, for tests. Unset or 0 means random.

## Run and test

```sh
go run .                        # needs the LLM service on LLM_SERVICE_URL
go vet ./... && go test ./...
go test -race ./api/...
```

`scripts/dev.sh` starts the LLM service (mock provider), the engine and the site together.
