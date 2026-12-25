#!/bin/bash
# 双击本文件即可启动「快速标签归档」（首次会自动安装依赖）
cd "$(dirname "$0")" || exit 1

if [ ! -d node_modules/electron ]; then
  echo "首次启动，正在安装依赖…"
  npm install --no-audit --no-fund || {
    echo
    echo "依赖安装失败，请检查网络后在终端执行：npm install"
    read -r -p "按回车关闭窗口…" _
    exit 1
  }
fi

npm start
