import json
import sys
from collections import Counter

live, new = (open(name, encoding="utf-8") for name in sys.argv[1:3])
rows = different = calls = 0
statuses, problems, fields = Counter(), Counter(), Counter()
texts = set()
for a, b in zip(live, new, strict=True):
    rows += 1
    x, y = json.loads(a), json.loads(b)
    calls += len(x["sent"])
    statuses[y["status"]] += 1
    problems.update(t["problem_code"] for t in y["attempts"] if t["problem_code"])
    texts.add(hash(y["prompt"]))
    if a != b:
        different += 1
        for k in x:
            if x[k] != y[k]:
                fields[k] += 1
                if fields[k] <= 4:
                    print("DIFFERENT", k, "\n  live", json.dumps(x[k])[:1500], "\n  new ", json.dumps(y[k])[:1500], "\n  sent", json.dumps(x["sent"][-1])[-600:])
print("turns", rows, "| different prompts", len(texts), "| calls to the provider", calls, "| DIFFERENCES", different, dict(fields))
print("statuses", dict(statuses))
print("problems", dict(problems.most_common()))
sys.exit(1 if different or not rows else 0)
