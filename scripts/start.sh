#!/bin/sh
# Use only OS tools until the private Node distribution has been verified.
set -eu
cd "$(dirname "$0")/.."
umask 077
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) platform=darwin-arm64; expected=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  Darwin-x86_64) platform=darwin-x64; expected=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  Linux-x86_64) platform=linux-x64; expected=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
  *) echo "暂不支持当前系统或处理器，请查看 README。" >&2; exit 1 ;;
esac
version=v24.24.0
name="node-$version-$platform"
dir=".nail/$name"
unset NODE_OPTIONS NODE_PATH
if [ ! -x "$dir/bin/node" ] || [ ! -f "$dir/lib/node_modules/npm/bin/npm-cli.js" ]; then
  mkdir -p .nail
  stage=$(mktemp -d '.nail/bootstrap.XXXXXXXX')
  trap 'rm -rf "$stage"' EXIT
  echo "首次准备 Node.js，下载约 55 MB，请保持联网…"
  curl --proto '=https' --proto-redir '=https' -fL --retry 4 --connect-timeout 30 --max-time 1200 \
    -o "$stage/node.tar.gz" "https://nodejs.org/dist/$version/$name.tar.gz"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$stage/node.tar.gz")
  else
    actual=$(shasum -a 256 "$stage/node.tar.gz")
  fi
  if [ "${actual%% *}" != "$expected" ]; then
    echo "Node.js 安装包校验失败，请检查网络后重新启动。" >&2
    exit 1
  fi
  tar -xzf "$stage/node.tar.gz" -C "$stage"
  if [ -e "$dir" ]; then mv "$dir" "$stage/previous"; fi
  mv "$stage/$name" "$dir"
  rm -rf "$stage"
  trap - EXIT
fi
exec "$dir/bin/node" scripts/oneclick.mjs "$@"
