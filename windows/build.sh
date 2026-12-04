#!/bin/bash
# Builds Cast Lite for Windows on a Mac (or Linux): the app with the .NET SDK, then the
# installer with NSIS. Needs ~/.dotnet (Microsoft's dotnet-install.sh) or dotnet on the PATH,
# and makensis (brew install makensis). Output: build/CastLite-Setup.exe
set -euo pipefail
cd "$(dirname "$0")"

DOTNET=$(command -v dotnet || echo "$HOME/.dotnet/dotnet")
VERSION=$(sed -n 's:.*<Version>\(.*\)</Version>.*:\1:p' CastLite.csproj)
OUT=build
SRC=bin/Release/net48

if [ ! -f AppIcon.ico ]; then
  swift scripts/make-icon.swift ../website/logo-icon.svg AppIcon.ico
fi

export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
"$DOTNET" build -c Release -nologo -v quiet
mkdir -p "$OUT"
# makensis crashes (std::bad_alloc) when no locale is set
LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8 makensis -V2 -DVERSION="$VERSION" -DSRC="$SRC" -DOUT="$OUT/CastLite-Setup.exe" installer.nsi
echo "Built $(pwd)/$OUT/CastLite-Setup.exe"
