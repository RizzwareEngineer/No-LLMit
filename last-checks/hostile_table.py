import sys, time
from fake import Fake
from eng import Engine
BAD = '<img src=x onerror="alert(1)"><script>alert(2)</script><iframe src=//evil.example></iframe> javascript:alert(3) \u202e'
def text(d, req, turn):
    d["reason"] = d["prompt"] = BAD; a = d["attempts"][0]; a["raw"] = a["model"] = a["reasoning"] = BAD; a["parsed"]["reason"] = BAD; time.sleep(0.5); return d
f = Fake(18541, 2, "one", 5, "now", text); e = Engine("now", 18540, 18541, 100000, pace="0.3")
time.sleep(int(sys.argv[1])); e.kill(); f.stop()
