#!/bin/sh
cd "$(dirname "$0")" || exit 1
sh scripts/start.sh "$@" && exit 0
echo "启动未完成。请保留上方提示，检查网络和磁盘空间，再双击重试。"
if [ -t 0 ]; then printf '按回车键关闭窗口…'; read -r answer; fi
exit 1
