#!/bin/zsh
set -euo pipefail
unsetopt bgnice 2>/dev/null || true

REPO_TARBALL_URL="https://codeload.github.com/tsongi/karacsonyi-kahoot/tar.gz/refs/heads/main"
NODE_VERSION="v22.14.0"
DEFAULT_INSTALL_DIR="$HOME/Desktop/karacsonyi-kahoot"
REQUESTED_PORT="${PORT:-3456}"
NO_OPEN="${NO_OPEN:-0}"
CHECK_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --check)
      CHECK_ONLY=1
      ;;
    -h|--help)
      echo "Használat: zsh start.zsh [--check]"
      echo "  --check    Környezet, Node.js és szintaxis ellenőrzése szerverindítás nélkül"
      echo "  NO_OPEN=1  Szerver indítása böngésző automatikus megnyitása nélkül"
      echo "  PORT=3456  Alapértelmezett port felülbírálása"
      exit 0
      ;;
    *)
      echo "⚠️  Ismeretlen kapcsoló: $arg" >&2
      echo "Használat: zsh start.zsh [--check]" >&2
      exit 2
      ;;
  esac
done

TMP_DL_DIR=""
SERVER_PID=""
CAFFEINATE_PID=""
CLEANING_UP=0

cleanup() {
  if (( CLEANING_UP )); then
    return
  fi
  CLEANING_UP=1

  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    local i=0
    while (( i < 20 )) && kill -0 "$SERVER_PID" 2>/dev/null; do
      sleep 0.1
      (( i++ )) || true
    done
    if kill -0 "$SERVER_PID" 2>/dev/null; then
      kill -9 "$SERVER_PID" 2>/dev/null || true
    fi
    wait "$SERVER_PID" 2>/dev/null || true
  fi

  if [[ -n "$CAFFEINATE_PID" ]] && kill -0 "$CAFFEINATE_PID" 2>/dev/null; then
    kill "$CAFFEINATE_PID" 2>/dev/null || true
    wait "$CAFFEINATE_PID" 2>/dev/null || true
  fi

  if [[ -n "$TMP_DL_DIR" && -d "$TMP_DL_DIR" ]]; then
    rm -rf "$TMP_DL_DIR" 2>/dev/null || true
  fi
}

handle_signal() {
  echo ""
  echo "🛑 Leállítás... (Stopping server...)"
  cleanup
  exit 0
}

trap cleanup EXIT
trap handle_signal INT TERM

node_major_version() {
  local bin="$1"
  if [[ -z "$bin" || ! -x "$bin" ]]; then
    echo "0"
    return
  fi
  local ver
  ver="$("$bin" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo "0")"
  if [[ "$ver" == <-> ]]; then
    echo "$ver"
  else
    echo "0"
  fi
}

download_project_to_desktop() {
  echo "📥 Karácsonyi Nagy Kvíz letöltése ide: $DEFAULT_INSTALL_DIR"
  echo "   (Downloading latest version from GitHub — no git needed...)"

  TMP_DL_DIR="$(mktemp -d "${TMPDIR:-/tmp}/karacsonyi-kahoot.XXXXXX")"
  local tarball="$TMP_DL_DIR/repo.tar.gz"
  local extract_root="$TMP_DL_DIR/extract"
  mkdir -p "$extract_root"

  /usr/bin/curl -fsSL "$REPO_TARBALL_URL" -o "$tarball"
  /usr/bin/tar -xzf "$tarball" -C "$extract_root"

  local -a top_dirs=("$extract_root"/*(N/))
  if (( ${#top_dirs[@]} == 0 )); then
    echo "❌ Sikertelen kicsomagolás: üres archívum érkezett." >&2
    exit 1
  fi
  local src_dir="${top_dirs[1]}"

  if [[ ! -f "$src_dir/server.js" ]]; then
    echo "❌ Sikertelen letöltés: a server.js nem található az archívumban." >&2
    exit 1
  fi

  mkdir -p "$DEFAULT_INSTALL_DIR"
  if [[ -d "$DEFAULT_INSTALL_DIR/.runtime" ]]; then
    echo "ℹ️  Meglévő .runtime/ mappa (hordozható Node.js) megőrizve."
  fi

  # Copy project files over while preserving existing .runtime/
  cp -R "$src_dir"/. "$DEFAULT_INSTALL_DIR"/
  chmod +x "$DEFAULT_INSTALL_DIR/start.zsh" "$DEFAULT_INSTALL_DIR/Inditas_TV.command" 2>/dev/null || true
  /usr/bin/xattr -dr com.apple.quarantine "$DEFAULT_INSTALL_DIR" 2>/dev/null || true

  rm -rf "$TMP_DL_DIR"
  TMP_DL_DIR=""
}

# --- 1. Resolve application directory (Path 1: curl | zsh, Path 2: local folder) ---
SCRIPT_PATH="${(%):-%x}"
APP_DIR=""
if [[ -n "$SCRIPT_PATH" && -f "$SCRIPT_PATH" ]]; then
  CANDIDATE_DIR="${SCRIPT_PATH:A:h}"
  if [[ -f "$CANDIDATE_DIR/server.js" ]]; then
    APP_DIR="$CANDIDATE_DIR"
  fi
fi

if [[ -z "$APP_DIR" ]]; then
  download_project_to_desktop
  APP_DIR="$DEFAULT_INSTALL_DIR"
fi

cd "$APP_DIR"

# --- 2. Build PATH & locate/bootstrap portable Node.js >= 18 ---
local_paths=(
  "/opt/homebrew/bin"
  "/usr/local/bin"
)
nvm_bins=("$HOME"/.nvm/versions/node/*/bin(N))
if (( ${#nvm_bins[@]} > 0 )); then
  local_paths+=("${nvm_bins[@]}")
fi
local_paths+=(
  "$HOME/.volta/bin"
  "$APP_DIR/.runtime/node/bin"
)
export PATH="${(j.:.)local_paths}:$PATH"

NODE_BIN=""
for candidate in \
  "$(whence -p node 2>/dev/null || true)" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$HOME/.volta/bin/node" \
  "$APP_DIR/.runtime/node/bin/node"
do
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    major="$(node_major_version "$candidate")"
    if (( major >= 18 )); then
      NODE_BIN="$candidate"
      break
    fi
  fi
done

if [[ -z "$NODE_BIN" && ${#nvm_bins[@]} -gt 0 ]]; then
  for nvm_bin in "${nvm_bins[@]}"; do
    candidate="$nvm_bin/node"
    if [[ -x "$candidate" ]]; then
      major="$(node_major_version "$candidate")"
      if (( major >= 18 )); then
        NODE_BIN="$candidate"
        break
      fi
    fi
  done
fi

if [[ -z "$NODE_BIN" ]]; then
  hw_arch="$(/usr/bin/uname -m)"
  if [[ "$hw_arch" == "arm64" ]]; then
    NODE_ARCH="darwin-arm64"
  else
    NODE_ARCH="darwin-x64"
  fi

  echo "📦 Node.js (>= 18) nem található — hordozható Node ${NODE_VERSION} (${NODE_ARCH}) letöltése..."
  echo "   (No Homebrew or sudo needed — installing locally into .runtime/node)"

  mkdir -p "$APP_DIR/.runtime"
  node_tar="$APP_DIR/.runtime/node-${NODE_VERSION}-${NODE_ARCH}.tar.gz"
  node_url="https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-${NODE_ARCH}.tar.gz"

  rm -f "$node_tar"
  /usr/bin/curl -fL --progress-bar "$node_url" -o "$node_tar"

  rm -rf "$APP_DIR/.runtime/node"
  mkdir -p "$APP_DIR/.runtime/node"
  /usr/bin/tar -xzf "$node_tar" -C "$APP_DIR/.runtime/node" --strip-components=1
  rm -f "$node_tar"

  /usr/bin/xattr -dr com.apple.quarantine "$APP_DIR/.runtime/node" 2>/dev/null || true

  NODE_BIN="$APP_DIR/.runtime/node/bin/node"
  if [[ ! -x "$NODE_BIN" ]] || (( $(node_major_version "$NODE_BIN") < 18 )); then
    echo "❌ A hordozható Node.js telepítése nem sikerült." >&2
    exit 1
  fi
fi

NODE_VER_STR="$("$NODE_BIN" -v)"
echo "🟢 Node.js kész: $NODE_VER_STR ($NODE_BIN)"

# --- 3. Dependencies check ---
if [[ -f "$APP_DIR/package.json" ]]; then
  HAS_DEPS="$("$NODE_BIN" -e '
    const fs = require("fs");
    try {
      const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const deps = pkg && pkg.dependencies && typeof pkg.dependencies === "object"
        ? Object.keys(pkg.dependencies)
        : [];
      process.stdout.write(deps.length > 0 ? "1" : "0");
    } catch (_) {
      process.stdout.write("0");
    }
  ' "$APP_DIR/package.json")"
else
  HAS_DEPS="0"
fi

if [[ "$HAS_DEPS" == "1" ]]; then
  NODE_DIR="${NODE_BIN:h}"
  NPM_BIN="$NODE_DIR/npm"
  if [[ ! -x "$NPM_BIN" ]]; then
    NPM_BIN="$(whence -p npm 2>/dev/null || true)"
  fi
  if [[ -z "$NPM_BIN" || ! -x "$NPM_BIN" ]]; then
    echo "❌ A package.json külső csomagokat igényel, de az npm nem található." >&2
    exit 1
  fi
  echo "📦 Függőségek telepítése (npm install --omit=dev)..."
  "$NPM_BIN" install --omit=dev
else
  echo "✅ Nincs szükség külső npm csomagokra (zero-dependency)."
fi

# --- 4. Syntax verification ---
"$NODE_BIN" -c "$APP_DIR/server.js" "$APP_DIR/lib/engine.js" "$APP_DIR/lib/qr.js"
echo "✅ Szintaxis-ellenőrzés rendben (server.js, lib/engine.js, lib/qr.js)."

if (( CHECK_ONLY )); then
  echo "🎄 Ellenőrzés sikeres! Mappa: $APP_DIR | Arch: $(/usr/bin/uname -m) | Node: $NODE_VER_STR"
  exit 0
fi

# --- 5. Clean up stale previous instance & choose free port ---
port_pids() {
  /usr/sbin/lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true
}

is_our_server_pid() {
  local pid="$1"
  local cmd cwd_line
  cmd="$(/bin/ps -p "$pid" -o command= 2>/dev/null || true)"
  if [[ "$cmd" == *"karacsonyi-kahoot"* && "$cmd" == *"server.js"* ]]; then
    return 0
  fi
  if [[ "$cmd" == *"server.js"* ]]; then
    cwd_line="$(/usr/sbin/lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep '^n' | head -n 1 || true)"
    if [[ "$cwd_line" == "n$APP_DIR" || "$cwd_line" == *"/karacsonyi-kahoot" ]]; then
      return 0
    fi
  fi
  return 1
}

stop_stale_on_port() {
  local target_port="$1"
  local pids raw_pid
  pids="$(port_pids "$target_port")"
  if [[ -z "$pids" ]]; then
    return 0
  fi
  local stopped_any=0
  for raw_pid in ${(f)pids}; do
    [[ -z "$raw_pid" ]] && continue
    if is_our_server_pid "$raw_pid"; then
      echo "♻️  Korábbi Karácsonyi Kvíz szerver leállítása a(z) ${target_port} porton (PID: ${raw_pid})..."
      kill "$raw_pid" 2>/dev/null || true
      stopped_any=1
    fi
  done
  if (( stopped_any )); then
    local tries=0
    while (( tries < 20 )); do
      local remaining
      remaining="$(port_pids "$target_port")"
      [[ -z "$remaining" ]] && return 0
      sleep 0.1
      (( tries++ )) || true
    done
    for raw_pid in ${(f)"$(port_pids "$target_port")"}; do
      [[ -z "$raw_pid" ]] && continue
      if is_our_server_pid "$raw_pid"; then
        kill -9 "$raw_pid" 2>/dev/null || true
      fi
    done
    sleep 0.2
  fi
}

stop_stale_on_port "$REQUESTED_PORT"

SELECTED_PORT=""
if [[ -z "$(port_pids "$REQUESTED_PORT")" ]]; then
  SELECTED_PORT="$REQUESTED_PORT"
else
  echo "ℹ️  A(z) ${REQUESTED_PORT} port másik alkalmazásnál foglalt — szabad port keresése..."
  for candidate_port in {3457..3465}; do
    stop_stale_on_port "$candidate_port"
    if [[ -z "$(port_pids "$candidate_port")" ]]; then
      SELECTED_PORT="$candidate_port"
      break
    fi
  done
fi

if [[ -z "$SELECTED_PORT" ]]; then
  echo "❌ Nem található szabad port a(z) ${REQUESTED_PORT} / 3457–3465 tartományban." >&2
  exit 1
fi

PORT="$SELECTED_PORT"

# --- 6. Keep MacBook Air display, HDMI TV output & Wi-Fi awake ---
if [[ -x /usr/bin/caffeinate ]]; then
  /usr/bin/caffeinate -dimsu -w $$ &
  CAFFEINATE_PID=$!
fi

# --- 7. Launch server on all interfaces (LAN Wi-Fi + localhost) ---
HOST=0.0.0.0 PORT="$PORT" "$NODE_BIN" "$APP_DIR/server.js" &
SERVER_PID=$!

# --- 8. Wait for /api/info health check (~15s) ---
INFO_JSON=""
for _ in {1..60}; do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "❌ A szerver váratlanul leállt indítás közben." >&2
    exit 1
  fi
  if INFO_JSON="$(/usr/bin/curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/api/info" 2>/dev/null)"; then
    if [[ -n "$INFO_JSON" ]]; then
      break
    fi
  fi
  sleep 0.25
done

if [[ -z "$INFO_JSON" ]]; then
  echo "❌ A szerver nem válaszolt időben: http://127.0.0.1:${PORT}/api/info" >&2
  exit 1
fi

PARSED_INFO="$(printf '%s' "$INFO_JSON" | "$NODE_BIN" -e '
  const fs = require("fs");
  const data = JSON.parse(fs.readFileSync(0, "utf8"));
  const lanIp = data.lanIp || "127.0.0.1";
  const pin = data.pin || "----";
  const joinUrl = data.joinUrl || `http://${lanIp}:${process.argv[1]}/play?pin=${pin}`;
  process.stdout.write(`${lanIp}\n${pin}\n${joinUrl}\n`);
' "$PORT")"

info_lines=("${(@f)PARSED_INFO}")
LAN_IP="${info_lines[1]:-127.0.0.1}"
GAME_PIN="${info_lines[2]:-----}"
JOIN_URL="${info_lines[3]:-http://${LAN_IP}:${PORT}/play?pin=${GAME_PIN}}"

# --- 9. Festive Hungarian + English Banner ---
echo ""
echo "╔════════════════════════════════════════════════════════════════╗"
echo "║         🎄  KARÁCSONYI NAGY KVÍZ — ELINDULT!  🎁               ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║  📺 TV / Házigazda (Host):  http://localhost:${PORT}/"
echo "║  📱 Telefon Wi-Fi link:     ${JOIN_URL}"
echo "║  🔑 Játék PIN (Game PIN):   ${GAME_PIN}"
echo "║  🌐 Helyi IP (LAN IP):      ${LAN_IP}"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║  🛡️  Ha felugrik a macOS Tűzfal (Firewall): kattints az        ║"
echo "║      \"Allow / Engedélyezés\" gombra!                            ║"
echo "║  🖥️  Nyomj 'F' billentyűt a TV böngészőben a teljes képernyőhöz║"
echo "║  🔌  HDMI-n keresztül a TV-n megy a kép és a hang is           ║"
echo "║  ☕  Alvó mód letiltva (caffeinate) — tartsd nyitva ezt az     ║"
echo "║      ablakot! Leállítás: Ctrl+C                                ║"
echo "╚════════════════════════════════════════════════════════════════╝"
echo ""

if [[ "$NO_OPEN" != "1" && -x /usr/bin/open ]]; then
  /usr/bin/open "http://localhost:${PORT}/" 2>/dev/null || true
fi

wait "$SERVER_PID"
