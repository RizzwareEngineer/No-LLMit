#!/usr/bin/env bash
set -u
for port in "$@"; do
  for pid in $(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null); do
    parent=$(ps -o ppid= -p "$pid" | tr -d ' ')
    kill "$pid" 2>/dev/null && echo "stopped :$port (pid $pid)"
    [ -n "$parent" ] && ps -o command= -p "$parent" | grep -qE "next (dev|start)" && kill "$parent" 2>/dev/null
  done
done
