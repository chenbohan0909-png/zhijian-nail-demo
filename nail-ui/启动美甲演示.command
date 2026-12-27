#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
url='http://127.0.0.1:4329/'
if [[ ${1:-} == --studio ]]; then url+='?studio'; fi

function nail_demo_ready() {
  curl --max-time 3 --fail --silent "$url" | grep -q '指间造物' &&
    curl --max-time 4 --fail --silent 'http://127.0.0.1:4329/api/v1/demo/bootstrap' | grep -q '"csrf"'
}
function start_nail_demo_in_session() {
  local domain="gui/$(id -u)" label='local.zhijianzaowu.studio4329'
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    launchctl kickstart "$domain/$label"
    return
  fi
  local directory
  directory=$(mktemp -d "${TMPDIR:-/tmp}/nail-studio-run.XXXXXX")
  # This job exists only for this login session. No login item is installed.
  python3 - "$directory" "$(command -v node)" <<'PY'
import os, pathlib, plistlib, sys
p = pathlib.Path(sys.argv[1])
config = dict(Label='local.zhijianzaowu.studio4329',
    WorkingDirectory=os.getcwd(), ProgramArguments=[sys.argv[2], 'isolated.mjs'],
    EnvironmentVariables=dict(NAIL_PLAN='v2-cached', NAIL_LIVE_VISION='0',
        NAIL_LIVE_IMAGES='1', NAIL_USE_EXISTING_HUBMIX='1', PATH=os.environ['PATH']),
    StandardOutPath=str(p/'service.log'), StandardErrorPath=str(p/'error.log'),
    RunAtLoad=True, KeepAlive=False, ProcessType='Interactive')
(p/'service.plist').write_bytes(plistlib.dumps(config))
PY
  launchctl bootstrap "$domain" "$directory/service.plist"
}
if ! nail_demo_ready; then
  if ! command -v node >/dev/null; then
    echo "未找到 Node.js，无法启动本机演示。"
    exit 1
  fi
  echo '正在启动美甲演示，请稍候…'
  if start_nail_demo_in_session; then
    for attempt in {1..35}; do
      if nail_demo_ready; then break; fi
      sleep 1
    done
  fi
  if ! nail_demo_ready; then
    if lsof -nP -iTCP:4329 -sTCP:LISTEN >/dev/null; then
      echo '本机 4329 端口已有程序运行，工作台还未就绪。'
      exit 1
    fi
    echo '切换到前台启动。演示期间请保留这个窗口。'
    (
      for attempt in {1..60}; do
        if nail_demo_ready; then open "$url"; break; fi
        sleep 1
      done
    ) &
    export NAIL_LIVE_IMAGES=1 NAIL_USE_EXISTING_HUBMIX=1 NAIL_LIVE_VISION=0 NAIL_PLAN=v2-cached
    exec node isolated.mjs
  fi
fi
echo "美甲演示已就绪  $url"
open "$url"
