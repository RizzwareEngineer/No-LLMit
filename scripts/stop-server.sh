#!/usr/bin/env bash
set -u
if [ $# -eq 0 ]; then
  lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | awk '/node/ {n=split($9,a,":"); print $2, a[n]}' | sort -u | while read -r pid port; do
    [ "$port" != 3100 ] && ps -o command= -p "$pid" | grep -q next && echo "dev server pid $pid on :$port"
  done
  ps -axo pid,etime,command | awk '/Google Chrome/ && /--headless/ && !/awk/ {
    n = split($2, t, /[-:]/); m = (n == 4 ? t[1]*1440 + t[2]*60 + t[3] : n == 3 ? t[1]*60 + t[2] : t[1]);
    if (m >= 30) print "headless chrome pid " $1 " up " m " min" }' | head
  exit 0
fi
for port in "$@"; do
  for pid in $(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null); do
    parent=$(ps -o ppid= -p "$pid" | tr -d ' ')
    kill "$pid" 2>/dev/null && echo "stopped :$port (pid $pid)"
    [ -n "$parent" ] && ps -o command= -p "$parent" | grep -qE "next (dev|start)" && kill "$parent" 2>/dev/null
  done
done
