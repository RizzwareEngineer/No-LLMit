import hashlib
import os
import random
import sys

sys.path.insert(0, os.getcwd())
import registry
from providers import mock

registry.rotated_lineup = lambda session: registry.LINEUP
first = mock.complete


def complete(request, messages, timeout):
    mock._rng = random.Random(hashlib.sha1(messages[-1]["content"].encode()).digest())
    return first(request, messages, timeout)


mock.complete = complete

import uvicorn
from app import app

uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
