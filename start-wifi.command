#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/opt/node@24/bin:/usr/local/opt/node@24/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node > /dev/null || ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"; then
  echo 'Для игры нужен Node.js 24 или новее.'
  exit 1
fi
echo 'Оставьте это окно открытым на время игры. Для остановки нажмите Control+C.'
echo 'В браузере на этом Mac откройте первую ссылку. Игроки подключаются по QR-коду в той же сети Wi-Fi.'
unset PUBLIC_URL
export HOST=0.0.0.0 PORT=3212
exec node server.mjs
