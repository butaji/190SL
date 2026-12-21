#!/bin/sh
# Run from the repository root with Basis Universal 1.16.3.
set -eu
mkdir -p tex/gpu
for path in tex/asphalt_4k.jpg tex/asphalt_gl.jpg tex/asphalt_rough.jpg tex/hd/*.jpg; do
  name=$(basename "$path" .jpg)
  case "$name" in
    afternoon|sunset|coast_*) continue ;;
    *_n|asphalt_gl|asphalt_rough) set -- -linear -uastc -uastc_level 1 ;;
    *) set -- -q 220 -comp_level 1 ;;
  esac
  basisu -file "$path" -output_file "tex/gpu/$name.ktx2" -ktx2 -mipmap -y_flip "$@"
done
