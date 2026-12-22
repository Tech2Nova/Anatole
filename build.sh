#!/usr/bin/env bash

#------------------------------------------------------------------------------
# @file
# Builds a Hugo site hosted on Vercel.
#
# 只需要 Hugo extended：主题从 themes/ 目录加载，不依赖 Go Modules / Node / Sass。
#------------------------------------------------------------------------------

main() {

  DART_SASS_VERSION=1.93.2
  HUGO_VERSION=0.152.2

  # 时区影响文章日期渲染（原来误设为 Europe/Oslo）
  export TZ=Asia/Shanghai

  # Install Dart Sass（Hugo 0.152 移除了 LibSass，主题 SCSS 编译必须用它）
  echo "Installing Dart Sass ${DART_SASS_VERSION}..."
  curl -sLJO "https://github.com/sass/dart-sass/releases/download/${DART_SASS_VERSION}/dart-sass-${DART_SASS_VERSION}-linux-x64.tar.gz"
  mkdir -p "${HOME}/.local"
  tar -C "${HOME}/.local" -xf "dart-sass-${DART_SASS_VERSION}-linux-x64.tar.gz"
  rm "dart-sass-${DART_SASS_VERSION}-linux-x64.tar.gz"
  export PATH="${HOME}/.local/dart-sass:${PATH}"

  # Install Hugo (extended)
  echo "Installing Hugo ${HUGO_VERSION}..."
  curl -sLJO "https://github.com/gohugoio/hugo/releases/download/v${HUGO_VERSION}/hugo_extended_${HUGO_VERSION}_linux-amd64.tar.gz"
  mkdir -p "${HOME}/.local/hugo"
  tar -C "${HOME}/.local/hugo" -xf "hugo_extended_${HUGO_VERSION}_linux-amd64.tar.gz"
  rm "hugo_extended_${HUGO_VERSION}_linux-amd64.tar.gz"
  export PATH="${HOME}/.local/hugo:${PATH}"

  echo "Verifying installation..."
  echo Dart Sass: "$(sass --version)"
  echo Hugo: "$(hugo version)"

  # Build the site
  # --cleanDestinationDir 防止陈旧页面残留进入部署产物
  echo "Building the site"
  if [ -n "${VERCEL_PROJECT_PRODUCTION_URL:-}" ]; then
    hugo --gc --minify --cleanDestinationDir --baseURL "https://${VERCEL_PROJECT_PRODUCTION_URL}"
  else
    # 本地执行时使用 config 中的 baseURL
    hugo --gc --minify --cleanDestinationDir
  fi

}

set -euo pipefail
main "$@"
