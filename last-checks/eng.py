import json, os, shutil, subprocess, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))


class Engine:
    def __init__(self, exe, port, llm, cap=40, tables="5/10:200", pace="0.001", keep=False, **env):
        self.port, self.dir = port, os.path.join(HERE, "data", f"{exe}-{port}")
        if not keep:
            shutil.rmtree(self.dir, ignore_errors=True)
        os.makedirs(self.dir, exist_ok=True)
        e = {k: v for k, v in os.environ.items() if not k.startswith(("SUPABASE", "TABLE", "LLM_", "OPENROUTER"))}
        e.update(PORT=str(port), LLM_SERVICE_URL=f"http://127.0.0.1:{llm}", LLM_SERVICE_TOKEN="only-for-this-test", HAND_LOG_DIR=self.dir, DAILY_CALL_CAP=str(cap), TABLES=tables, TABLE_PACE=pace, **env)
        self.logpath = os.path.join(self.dir, "engine.log")
        self.log = open(self.logpath, "ab")
        self.p = subprocess.Popen([os.path.join(HERE, exe)], env=e, stdout=self.log, stderr=self.log, stdin=subprocess.DEVNULL)
        for _ in range(100):
            try:
                self.get("/health")
                return
            except Exception:
                time.sleep(0.1)
        raise SystemExit("engine did not start: " + open(self.logpath).read()[-500:])

    def get(self, path, headers={}):
        return urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", headers=headers), timeout=10).read()

    def usage(self):
        return json.loads(self.get("/api/usage"))["table"]

    def kill(self):
        self.p.kill()
        self.p.wait()
        self.log.close()
