import json, random, socket, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAMES = ["GPT-OSS 20B", "Claude Haiku 5.5", "Gemma 3 12B", "Llama 3.1 8B", "Mistral Nemo", "DeepSeek V4 Flash", "Phi-4", "Qwen 3.7 Flash", "Cohere Command R7B"]


class Fake:
    def __init__(self, port, calls=2, mode="one", budget=1.0, shape="now", text=None, delay=0.0):
        self.calls, self.mode, self.budget, self.shape, self.text, self.delay = calls, mode, budget, shape, text, delay
        self.sent, self.turns, self.paths, self.lock = [], 0, {}, threading.Lock()
        self.asked = []
        fake = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def out(self, body, code=200):
                b = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def seen(self):
                k = f"{self.command} {self.path.split('?')[0]}"
                with fake.lock:
                    fake.paths[k] = fake.paths.get(k, 0) + 1

            def do_GET(self):
                self.seen()
                p = self.path.split("?")[0]
                if p == "/models":
                    b = {"provider": "openrouter", "seated": NAMES, "turn_budget_s": fake.budget}
                    if fake.shape == "now":
                        b["calls_per_turn"] = fake.calls
                    return self.out(b)
                if p == "/usage":
                    return self.out({"provider": "openrouter", "spend": {"used_usd": 1.5, "limit_usd": 10}})
                if p == "/prompt" and fake.shape == "main":
                    return self.out({"prompt_version": "abc", "system_prompt": "sys", "provider": "openrouter", "settings": {}})
                self.out({"detail": "no"}, 405 if p == "/prompt" else 404)

            def do_POST(self):
                self.seen()
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                p = self.path.split("?")[0]
                if p == "/prompt":
                    return self.out({"prompt_version": "abc", "prompt": "PROMPT for " + req["player_name"] + " " + " ".join(req["hole_cards"])})
                fake.decide(self, req)

        class S(ThreadingHTTPServer):
            daemon_threads = True
            request_queue_size = 64

            def handle_error(self, *a):
                pass

        self.srv = S(("127.0.0.1", port), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def provider(self, n=1):
        with self.lock:
            self.sent += [time.time()] * n

    def stop(self):
        self.srv.shutdown()
        self.srv.server_close()

    def attempt(self, n, move, retries=0, raw=None):
        a = {"attempt": n, "retry_prompt": None if n == 1 else "again", "raw": raw or f"ACTION: {move['action']}", "reasoning": "THINK", "parsed": dict(move), "stated_action": move["action"], "problem_code": None, "problem": None, "finish_reason": "stop", "model": "m/x", "upstream_provider": "up", "generation_id": "g", "tokens_in": 1, "tokens_out": 1, "reasoning_tokens": 0, "cached_tokens": 0, "cost_usd": 0.0, "latency_ms": 1, "provider_retries": retries, "timed_out": False, "error": None}
        return a

    def decide(self, h, req):
        with self.lock:
            self.turns += 1
            turn = self.turns
        legal = {a["type"].replace("-", "_"): a for a in req["legal_actions"]}
        act = random.choices(["CHECK" if "CHECK" in legal else "CALL" if "CALL" in legal else "FOLD", "FOLD" if "CHECK" not in legal else "CHECK"], [6, 4])[0]
        move = {"action": act, "amount": 0, "reason": "because"}
        n, mode, retries = self.calls, self.mode, 0
        if mode == "mix":
            mode = random.choice(["one", "all", "break", "500", "hang", "junk"])
        made = {"one": 1}.get(mode, n)
        if mode == "over":
            made = n + 2
        if mode == "retries":
            retries = 2
        self.provider(made * (1 + retries))
        if self.delay:
            time.sleep(self.delay)
        if mode == "break":
            h.connection.shutdown(socket.SHUT_RDWR)
            h.close_connection = True
            return
        if mode == "500":
            return h.out({"detail": "boom"}, 500)
        if mode == "junk":
            return h.out(b'{"action": "CHE')
        if mode == "hang":
            time.sleep(self.budget + 7)
            h.close_connection = True
            return
        shown = {"under": 1, "empty": 0}.get(mode, made)
        d = {**move, "status": "ok", "error": None, "prompt": "PROMPT", "prompt_version": "abc", "system_prompt": "SYS", "provider": "openrouter", "settings": {}, "model_requested": "m/x", "latency_ms": 3, "retried": shown > 1, "retry_prompt": None, "raw": "r", "model": "m/x",
             "attempts": [self.attempt(i + 1, move, retries) for i in range(shown)]}
        if self.text:
            d = self.text(d, req, turn)
        if d is None:
            h.close_connection = True
            return
        h.out(d)
