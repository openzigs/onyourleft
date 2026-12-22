#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only, never merged: fetch the one new model S5 tries, into
# public/spike-4618/models/, which is gitignored. Nothing here is committed.
#
#   Painted Wooden Bench, by Kirill Sannikov, Poly Haven, CC0-1.0
#   https://polyhaven.com/a/painted_wooden_bench  (read 2026-12-22)
#
# Poly Haven is a source ADR 0026 D-4 accepts. The files are the site's own
# glTF at 1k, unprocessed: the realistic pipeline (tools/realistic) would make
# them one .glb with KTX2 textures at the size its table gives a structure.
set -euo pipefail
out="$(cd "$(dirname "$0")/../.." && pwd)/public/spike-4618/models"
mkdir -p "$out/textures"
base=https://dl.polyhaven.org/file/ph-assets/Models
fetch() { curl -fsSL -A "asset-fetch-script" "$1" -o "$2"; }
fetch "$base/gltf/1k/painted_wooden_bench/painted_wooden_bench_1k.gltf" "$out/painted_wooden_bench_1k.gltf"
fetch "$base/gltf/4k/painted_wooden_bench/painted_wooden_bench.bin" "$out/painted_wooden_bench.bin"
for map in diff nor_gl arm; do
  fetch "$base/jpg/1k/painted_wooden_bench/painted_wooden_bench_${map}_1k.jpg" \
    "$out/textures/painted_wooden_bench_${map}_1k.jpg"
done
(cd "$out" && shasum -a 256 painted_wooden_bench_1k.gltf painted_wooden_bench.bin textures/*.jpg && wc -c painted_wooden_bench_1k.gltf painted_wooden_bench.bin textures/*.jpg)
