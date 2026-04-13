#!/bin/bash
echo ""
echo " =========================================="
echo "   Science PPT Generator - Starting..."
echo " =========================================="
echo ""

cd "$(dirname "$0")"

if ! command -v node &> /dev/null; then
  echo " ERROR: Node.js not found!"
  echo " Install from https://nodejs.org"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo " Installing dependencies..."
  npm install
  echo ""
fi

echo " Starting server at http://localhost:3847"
echo " Press Ctrl+C to stop."
echo ""

# Open browser after 1.5s
(sleep 1.5 && open "http://localhost:3847" 2>/dev/null || xdg-open "http://localhost:3847" 2>/dev/null) &

node server.mjs
