#!/bin/bash
# Compile programs/ into web/*.wasm. Needs Docker (about 350 MB while building). The results are in git, so this is only for changes.
set -euo pipefail
cd "$(dirname "$0")"
docker build -o web programs
ls -l web/*.wasm
