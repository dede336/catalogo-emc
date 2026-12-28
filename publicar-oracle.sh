#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/catalogo-emc-site
service=catalogo-emc.service
[[ "$(systemctl show "$service" -p WorkingDirectory --value)" == "$PWD" ]]
systemctl is-active --quiet "$service"
sudo -n true
base=$(mktemp -d "$HOME/emc-backup.XXXXXXXX")
echo "Backup em $base"
git show 218ee2582db57ca205c36e6075740f694998e7eb:instalar-montador.cjs > "$base/install.cjs"
echo "313b597d20837b0a6dfc4becdd93207da01e66a569985ee2350e1261423280ec  $base/install.cjs" | sha256sum -c -
original=(server.cjs diversos.cjs public/index.html)
new=(montador-emc.html personalizados.cjs public/personalizados.js)
for f in "${new[@]}"; do
 if [[ -e "$f" || -L "$f" ]]; then echo "Já existe $f. Instalação interrompida."; exit 1; fi
done
mkdir -p "$base/stage/public"
cp -p --parents "${original[@]}" "$base/"
cp -p --parents "${original[@]}" "$base/stage/"
(
 cd "$base/stage"
 node "$base/install.cjs" "$1"
 for f in server.cjs diversos.cjs personalizados.cjs public/personalizados.js; do node --check "$f"; done
)
health(){
 local pid
 pid=$(systemctl show "$service" -p MainPID --value)
 [[ "$pid" -gt 0 ]] || return 1
 local port
 port=$(tr '\0' '\n' < "/proc/$pid/environ" | sed -n 's/^PORT=//p')
 curl -fsS --max-time 3 "http://127.0.0.1:${port:-8080}/health" 2>/dev/null | grep -q '"ok":true'
}
health || { echo 'Não foi possível verificar a saúde inicial. Nada alterado.'; exit 1; }
rollback(){
 trap - ERR
 echo "Restaurando versão anterior"
 for f in "${original[@]}"; do cp -p "$base/$f" "$f"; done
 for f in "${new[@]}"; do rm -f -- "$f"; done
 sudo -n systemctl restart "$service"
 exit 1
}
trap rollback ERR
for f in "${new[@]}" "${original[@]}"; do cp -p "$base/stage/$f" "$f"; done
sudo -n systemctl restart "$service"
for i in {1..15}; do
 sleep 1
 if systemctl is-active --quiet "$service" && health; then
  trap - ERR
  echo 'Montador instalado. Catálogo EMC ativo e /health OK.'
  exit 0
 fi
done
rollback
