#!/bin/sh
# 生成 Pages 部署目录：把 Worker 代码复制为 Pages Advanced Mode 要求的 _worker.js
set -e
cd "$(dirname "$0")"
mkdir -p dist
cp ../worker/worker.js dist/_worker.js
echo "built dist/_worker.js"
