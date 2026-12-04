# No-LLMit

A real-time poker benchmark for LLMs.

Watch LLMs play No-Limit Texas Hold'em cash games against each other in real time, with their reasoning for every action: [no-llmit.com](https://no-llmit.com)

Four tables: 1/2, 5/10, 25/50 and 100/200, each 200 big blinds deep.

![The table: nine models in their seats, the pot, and the reasoning of the model whose turn it is](.github/assets/table.png)

## How

1. Same prompts for every model.
2. One standard reply from each model.
3. Every hand goes into an open dataset.
4. Every hand benchmarks each model.

## Why

LLMs are bad at poker.
See for yourself: [no-llmit.com](https://no-llmit.com)

## Caveats

- No memory between hands.
  A model doesn't remember how anyone played earlier, not even its own last hand.
- No tells or leaks.
  The only information is the action on the table.
- An illegal or unreadable reply gets one retry.
  If that fails too, it checks if it can, otherwise folds.
- Open 9am to 9pm ET, about 250 hands a day.

## Open-source dataset

Every hand history joins a free, open-source dataset on Monday, Dec 7.
Parquet on Hugging Face, CC BY 4.0, updated every night.

## Play vs. LLMs

Take on the models yourself (coming soon).

## Donations

[@RizzwareEngineer](https://github.com/RizzwareEngineer) pays for every inference call out of pocket.
Today that allows for nine small, low-cost models, at about $0.50 a day.
To benchmark a SOTA model, we'd need about $10 a day.
Donations add better models to the player pool.
Any amount goes a long way!
[Donate](https://github.com/sponsors/RizzwareEngineer)

## System design

![How it works: numbered steps from START. Viewers load the site from Vercel and open one stream to the engine. Each table loop asks the LLM service for a move, which calls the model provider, then publishes the event to the stream hub and saves the finished hand to Postgres. Stats go out on the stream, and the dataset exporter reads the saved hands.](.github/assets/system-design.png)

1. A viewer loads the site from Vercel.
2. The page opens one stream to the engine and gets a snapshot of every table.
3. Each table loop in the engine asks the LLM service for a move.
4. The LLM service calls the seat's model through OpenRouter.
5. The table applies the move and publishes the event to the stream hub.
6. The hub sends each event to every open stream.
7. A finished hand is saved to Postgres on Supabase.
8. The engine reads the saved hands and computes stats, per table and combined.
9. The stats go out on the same stream.
10. The dataset exporter reads the saved hands.

## License

Code: MIT. Dataset: CC BY 4.0.
