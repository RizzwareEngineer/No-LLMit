import asyncio
import json
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

import decide
from conftest import preflop_request
from providers import openrouter

LIMIT = 1.0
MARGIN = 1.0
PIECE_PAUSE = 0.1
PIECES = 30
GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."
BODY = json.dumps({
    "id": "gen-123", "provider": "DeepInfra", "model": "microsoft/phi-4-host",
    "choices": [{"finish_reason": "stop", "message": {"content": GOOD, "reasoning": "Thinking é..."}}],
    "usage": {"prompt_tokens": 500, "completion_tokens": 60, "cost": 0.25,
              "completion_tokens_details": {"reasoning_tokens": 40}, "prompt_tokens_details": {"cached_tokens": 8}},
}, ensure_ascii=False).encode()
STATUS_LINE = b"HTTP/1.1 200 OK\r\n"


def headers(length: int) -> bytes:
    return b"Content-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % length


def good_reply(server, conn):
    conn.sendall(STATUS_LINE + headers(len(BODY)) + BODY)


def silence(server, conn):
    server.stopped.wait()


def slow_body(server, conn):
    conn.sendall(STATUS_LINE + headers(len(BODY)))
    size = len(BODY) // PIECES + 1
    server.send_slowly(conn, [BODY[i:i + size] for i in range(0, len(BODY), size)])


def blanks_before_the_body(server, conn):
    conn.sendall(STATUS_LINE + headers(PIECES + len(BODY)))
    server.send_slowly(conn, [b" "] * PIECES + [BODY])


def slow_header_lines(server, conn):
    conn.sendall(STATUS_LINE)
    server.send_slowly(conn, [b"X-Slow-%d: 1\r\n" % i for i in range(PIECES)] + [headers(len(BODY)) + BODY])


class LocalServer:
    def __init__(self, *behaviours):
        self.behaviours = behaviours
        self.requests: list[tuple[bytes, dict]] = []
        self.connections = 0
        self.stopped = threading.Event()
        self.lock = threading.Lock()
        self.listener = socket.create_server(("127.0.0.1", 0))
        self.address = "127.0.0.1:%d" % self.listener.getsockname()[1]
        threading.Thread(target=self.accept, daemon=True).start()

    def accept(self):
        while True:
            try:
                conn, _ = self.listener.accept()
            except OSError:
                return
            self.connections += 1
            threading.Thread(target=self.serve, args=(conn,), daemon=True).start()

    def serve(self, conn):
        with conn:
            try:
                head, body = self.read_request(conn)
                with self.lock:
                    self.requests.append((head, json.loads(body)))
                    behaviour = self.behaviours[min(len(self.requests), len(self.behaviours)) - 1]
                behaviour(self, conn)
            except OSError:
                pass

    def read_request(self, conn):
        data = b""
        while b"\r\n\r\n" not in data:
            data += self.receive(conn)
        head, body = data.split(b"\r\n\r\n", 1)
        [length] = [int(line.split(b":")[1]) for line in head.split(b"\r\n") if line.lower().startswith(b"content-length:")]
        while len(body) < length:
            body += self.receive(conn)
        return head, body

    def receive(self, conn):
        data = conn.recv(65536)
        if not data:
            raise ConnectionError("the client left")
        return data

    def send_slowly(self, conn, pieces):
        for piece in pieces:
            if self.stopped.wait(PIECE_PAUSE):
                return
            conn.sendall(piece)

    def close(self):
        self.stopped.set()
        self.listener.close()


@pytest.fixture
def serve(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    monkeypatch.setenv("no_proxy", "*")
    monkeypatch.setattr(decide, "REQUEST_TIMEOUT", LIMIT)
    monkeypatch.setattr(decide, "BACKOFF", (0.0, 0.0))
    servers = []

    def start(*behaviours, scheme="http"):
        server = LocalServer(*behaviours)
        servers.append(server)
        monkeypatch.setattr(openrouter, "API_URL", f"{scheme}://{server.address}/api/v1/chat/completions")
        return server

    yield start
    for server in servers:
        server.close()


@pytest.mark.parametrize("behaviour", [slow_body, blanks_before_the_body, slow_header_lines, silence])
def test_a_reply_that_is_not_complete_in_time_ends_at_the_limit_as_a_timeout_and_is_not_asked_again(serve, behaviour):
    server = serve(behaviour)
    start = time.monotonic()
    out = decide.decide(preflop_request(), openrouter.complete)
    elapsed = time.monotonic() - start
    assert (out["status"], out["attempts"][0]["timed_out"], len(server.requests)) == ("timeout", True, 1)
    assert LIMIT <= elapsed < LIMIT + MARGIN
    assert out["error"]


def test_no_event_loop_is_left_open_after_a_reply_or_a_timeout(serve, monkeypatch):
    serve(good_reply, silence)
    opened = []
    new_loop = asyncio.new_event_loop

    def remembered():
        opened.append(new_loop())
        return opened[-1]

    monkeypatch.setattr(asyncio, "new_event_loop", remembered)
    assert [decide.decide(preflop_request(), openrouter.complete)["status"] for _ in range(2)] == ["ok", "timeout"]
    assert [loop.is_closed() for loop in opened] == [True, True]


def test_a_good_reply_is_read_with_all_its_fields(serve):
    server = serve(good_reply)
    messages = [{"role": "user", "content": "x"}]
    reply = openrouter.complete(preflop_request(), messages, 5)
    assert reply == {
        "raw": GOOD, "model": "microsoft/phi-4-host", "usage": json.loads(BODY)["usage"], "reasoning_tokens": 40,
        "finish_reason": "stop", "upstream_provider": "DeepInfra", "reasoning": "Thinking é...",
        "generation_id": "gen-123", "cached_tokens": 8,
    }
    [(head, body)] = server.requests
    assert head.startswith(b"POST /api/v1/chat/completions HTTP/1.1\r\n")
    sent_headers = {line.split(b": ")[0].lower(): line.split(b": ")[1] for line in head.split(b"\r\n")[1:]}
    assert sent_headers[b"authorization"] == b"Bearer test-key"
    assert sent_headers[b"http-referer"] == b"https://no-llmit.com"
    assert body == {
        "model": "microsoft/phi-4", "messages": messages, "temperature": 0.7, "max_tokens": 1536,
        "reasoning": {"max_tokens": 1024}, "usage": {"include": True},
    }


@pytest.mark.parametrize("key,status", [("sk-or-secret \n", "ok"), ("sk-or-\nsecret", "api_error")])
def test_a_key_with_white_space_works_or_fails_without_showing_the_key(serve, monkeypatch, key, status):
    server = serve(good_reply)
    monkeypatch.setenv("OPENROUTER_API_KEY", key)
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["status"], len(server.requests)) == (status, int(status == "ok"))
    assert "secret" not in repr(out)


def test_a_seat_that_waits_does_not_hold_up_the_seat_of_another_table(serve):
    server = serve(silence, good_reply)

    def timed_turn():
        start = time.monotonic()
        return decide.decide(preflop_request(), openrouter.complete)["status"], time.monotonic() - start

    with ThreadPoolExecutor(2) as seats:
        turns = sorted(turn.result() for turn in [seats.submit(timed_turn), seats.submit(timed_turn)])
    assert [status for status, _ in turns] == ["ok", "timeout"]
    assert turns[0][1] < LIMIT and turns[1][1] < LIMIT + MARGIN
    assert len(server.requests) == 2


def test_a_tls_handshake_that_stalls_is_a_connection_that_is_tried_again(serve, monkeypatch):
    server = serve(silence, scheme="https")
    monkeypatch.setattr(openrouter, "CONNECT_TIMEOUT", 0.1)
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["status"], out["attempts"][0]["provider_retries"]) == ("timeout", 2)
    assert (server.connections, server.requests) == (3, [])


def test_a_name_lookup_that_stalls_ends_at_the_connection_limit_and_is_tried_again(serve, monkeypatch):
    serve(silence)
    monkeypatch.setattr(openrouter, "CONNECT_TIMEOUT", 0.1)
    monkeypatch.setattr(openrouter, "API_URL", "http://slow-lookup.invalid/")
    lookups = []
    answered = threading.Event()

    def slow_lookup(host, *args, **kwargs):
        lookups.append(host)
        answered.wait(2)
        raise socket.gaierror("no answer")

    monkeypatch.setattr(socket, "getaddrinfo", slow_lookup)
    start = time.monotonic()
    out = decide.decide(preflop_request(), openrouter.complete)
    elapsed = time.monotonic() - start
    answered.set()
    assert (out["status"], len(lookups)) == ("timeout", 3)
    assert elapsed < 3 * 0.1 + MARGIN


def test_both_steps_of_a_connection_fit_in_the_time_of_one_request():
    assert 2 * openrouter.CONNECT_TIMEOUT < decide.REQUEST_TIMEOUT
