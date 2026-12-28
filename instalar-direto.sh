#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/catalogo-emc-site
ref=$(git rev-parse --verify "$1^{commit}")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
echo "Preparando montador e modelos 3D..."
for i in {000..024}; do
 git cat-file blob "$ref:montador-emc/parte-$i" || exit 1
done > "$work/original.html"
echo "c6e349bb0cd3fe7349697abf3260f420e521b5297976c1f685fff0bddd828523  $work/original.html" | sha256sum -c -
git show "$ref:publicar-oracle.sh" > "$work/publicar.sh"
bash "$work/publicar.sh" "$work/original.html"
