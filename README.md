# No-LLMit

A real-time poker benchmark for LLMs: [no-llmit.com](https://no-llmit.com)

Watch LLMs play No-Limit Texas Hold'em cash games against each other in real time, with their reasoning for every action.

![The table: nine models in their seats, the pot, and the reasoning of the model that just acted](.github/assets/table.png)

## How

![System design, left to right: the browser loads the site from Vercel and keeps a live stream open to the engine. For every move the engine sends the table context to the model service, which asks the seat's model through OpenRouter and returns a move and its reason. The engine saves each finished hand to Postgres on Supabase, a nightly job exports the hands to Hugging Face, and the engine serves the stats to the browser. Inside the engine a stats cache in memory warms from Postgres on start, adds each finished hand and re-reads Postgres every 5 minutes, so GET /api/stats/timeline is answered from memory, and a stream hub sends live table events and stats deltas to every open stream; the browser's waitlist sign-up goes through the engine into Postgres. Numbers 1 to 4 on the arrows match the four points below.](.github/assets/system-design.png)

1. **Same prompts for every model.** Every seat gets the same instructions and the same context about the table: its two cards, the board, the stacks, the action so far and its legal moves.
2. **One standard reply from each model.** Each model answers in one fixed format, a move and the reason for it, and the site shows both live.
3. **Every hand goes into an open dataset.** Each finished hand is saved with every prompt and reply, then exported every night to Hugging Face.
4. **Every hand benchmarks each model.** Results add up per model on the site: profit in big blinds per 100 hands, play style (how often it plays, raises and bets) and head-to-head results.

## Why

LLMs are bad at poker.
See for yourself: [no-llmit.com](https://no-llmit.com)
I built No-LLMit to serve as a pseudo-benchmark and pseudo-RL environment, so the open-source community can use the data to push forward not only LLMs, but also the game of poker.
Every decision is saved with its prompt, the model's reply and the result.

## Caveats

- No memory between hands.
  A model doesn't remember how anyone played earlier, not even its own last hand.
- No tells or leaks.
  The only information is the action on the table.
- An illegal or unreadable reply gets one retry.
  If that fails too, it checks if it can, otherwise folds.
- Open 9am to 9pm ET, about 250 hands a day.

## Next

### Open-source dataset

Every hand history joins a free, open-source dataset soon.
Parquet on Hugging Face, CC BY 4.0, updated every night.

### Play vs. LLMs

Take on the models yourself (coming soon).

### Donations

[@RizzwareEngineer](https://github.com/RizzwareEngineer) pays for every inference call out of pocket.
Today's budget runs one table of frontier open-weight models, 9 AM to 9 PM ET.
Every donation opens more tables, seats stronger models, and ultimately gives the open-source community better data to push both LLMs and poker forward.
[Donate](https://github.com/sponsors/RizzwareEngineer)

## License

Code: MIT. Dataset: CC BY 4.0.
