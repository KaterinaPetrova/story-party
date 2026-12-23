#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/opt/node@24/bin:/usr/local/opt/node@24/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
echo 'Откройте http://127.0.0.1:3210/ на этом Mac. Для остановки нажмите Control+C.'
unset PUBLIC_URL
export HOST=127.0.0.1 PORT=3210
exec node server.mjs
