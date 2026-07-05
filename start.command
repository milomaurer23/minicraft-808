#!/bin/bash
# ═══════════════════════════════════════════════════
#  MiniCraft 808 — one-click launcher
#  Double-click this file to play (loads the real TR808 samples).
# ═══════════════════════════════════════════════════

cd "$(dirname "$0")" || exit 1

PORT=8000
# If 8000 is taken, walk up until we find a free port.
while lsof -i ":$PORT" >/dev/null 2>&1; do
    PORT=$((PORT + 1))
done

echo "🎵  Starting MiniCraft 808 on http://localhost:$PORT/ ..."
python3 -m http.server "$PORT" >/dev/null 2>&1 &
SERVER_PID=$!

# Stop the server when this window is closed or Ctrl+C is pressed.
trap 'echo; echo "⏹  Stopping server..."; kill $SERVER_PID 2>/dev/null; exit 0' INT TERM

sleep 1
open "http://localhost:$PORT/index.html"

echo "▶  Now playing in your browser."
echo "   Keep this window open while you play."
echo "   Press Ctrl+C (or just close this window) to stop the server."
wait $SERVER_PID
