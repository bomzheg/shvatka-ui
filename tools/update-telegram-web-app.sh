#!/usr/bin/env sh
# Refresh the vendored Telegram Mini App script (src/assets/vendor/telegram-web-app.js).
# The app serves it from its own bundle instead of telegram.org; run this when
# Telegram ships a new Bot API version and commit the result.
set -eu
cd "$(dirname "$0")/.."
curl -fsSL https://telegram.org/js/telegram-web-app.js -o src/assets/vendor/telegram-web-app.js
echo "Updated src/assets/vendor/telegram-web-app.js"
