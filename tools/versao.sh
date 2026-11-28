#!/bin/sh
# Carimba uma versão nova em todos os links de JS/CSS, para o navegador não usar arquivos antigos guardados.
# Rode antes de cada publicação:  sh tools/versao.sh
cd "$(dirname "$0")/.." || exit 1
V=$(date +%Y%m%d%H%M)
sed -i -E "s#(\"\./[a-z-]+\.js)(\?v=[0-9]+)?\"#\1?v=$V\"#g" js/*.js
sed -i -E "s#(src=\"js/app\.js)(\?v=[0-9]+)?\"#\1?v=$V\"#; s#(href=\"css/style\.css)(\?v=[0-9]+)?\"#\1?v=$V\"#" index.html
echo "versão $V"
