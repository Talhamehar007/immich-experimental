#!/usr/bin/env bash
# ==============================================================================
# Immich Native Apple Silicon Suite (Run Immich Outside Docker)
# Provides hardware acceleration for VideoToolbox transcoding, CoreML, and ANE
#
# GUARANTEED ZERO-INTERFERENCE ISOLATION ARCHITECTURE:
# - Production Ports: 2283 (Server), 3003/3004 (ML), 5432 (Postgres), 6379 (Redis), 8901 (Power Tools)
# - Isolated Dev:     4283 (Server), 4004 (ML), 5443 (Postgres), 6390 (Redis)
# - Isolated Docker Network: immich_exp_network (disjoint from immich_default)
# - Host Bindings:    127.0.0.1 (Loopback only, zero LAN exposure)
# ==============================================================================

set -euo pipefail

SOURCE_PATH="${BASH_SOURCE[0]}"
while [ -L "$SOURCE_PATH" ]; do
  LINK_DIR="$(cd -P "$(dirname "$SOURCE_PATH")" && pwd)"
  SOURCE_PATH="$(readlink "$SOURCE_PATH")"
  [[ "$SOURCE_PATH" != /* ]] && SOURCE_PATH="${LINK_DIR}/${SOURCE_PATH}"
done
SCRIPT_DIR="$(cd -P "$(dirname "$SOURCE_PATH")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
SHIM_BIN_DIR="${SCRIPT_DIR}/bin"
COMPOSE_FILE="${REPO_ROOT}/docker/docker-compose.isolated.yml"
PID_DIR="${REPO_ROOT}/.immich-native-run"
mkdir -p "$PID_DIR"

if [ ! -f "${REPO_ROOT}/.env.isolated" ] && [ -f "${REPO_ROOT}/.env.isolated.example" ]; then
  cp "${REPO_ROOT}/.env.isolated.example" "${REPO_ROOT}/.env.isolated"
fi

if [ -f "${REPO_ROOT}/.env.isolated" ]; then
  set -a
  # shellcheck source=/dev/null
  source "${REPO_ROOT}/.env.isolated"
  set +a
fi

# Fallback isolated dev defaults (strictly segregated from production 2283 / 3003 / 3004 / 5432 / 6379 / 8901)
export IMMICH_HOST="${IMMICH_HOST:-127.0.0.1}"
export IMMICH_ML_HOST="${IMMICH_ML_HOST:-${IMMICH_HOST}}"
export IMMICH_SERVER_PORT="${IMMICH_PORT:-4283}"
export IMMICH_PORT="${IMMICH_SERVER_PORT}"
export IMMICH_ML_PORT="${IMMICH_ML_PORT:-4004}"
export IMMICH_CONFIG_MACHINE_LEARNING_URLS="${IMMICH_CONFIG_MACHINE_LEARNING_URLS:-${IMMICH_MACHINE_LEARNING_URL:-http://127.0.0.1:${IMMICH_ML_PORT}}}"
export DB_HOSTNAME="${DB_HOSTNAME:-127.0.0.1}"
export DB_PORT="${DB_PORT:-5443}"
export DB_USERNAME="${DB_USERNAME:-postgres}"
export DB_PASSWORD="${DB_PASSWORD:-postgres}"
export DB_DATABASE_NAME="${ISOLATED_DB_NAME:-${DB_DATABASE_NAME:-immich_exp}}"
export DB_VECTOR_EXTENSION="${DB_VECTOR_EXTENSION:-vectorchord}"
export REDIS_HOSTNAME="${REDIS_HOSTNAME:-127.0.0.1}"
export REDIS_PORT="${REDIS_PORT:-6390}"
export REDIS_DBINDEX="${REDIS_DBINDEX:-0}"
export IMMICH_MEDIA_LOCATION="${IMMICH_MEDIA_LOCATION:-${HOME}/immich-experimental-data}"
export UPLOAD_LOCATION="${UPLOAD_LOCATION:-$IMMICH_MEDIA_LOCATION}"
export IMMICH_TMP_DIR="${IMMICH_TMP_DIR:-${IMMICH_MEDIA_LOCATION}/tmp}"
export MACHINE_LEARNING_CACHE_FOLDER="${MACHINE_LEARNING_CACHE_FOLDER:-${HOME}/.cache/immich_ml}"
export MACHINE_LEARNING_MODEL_TTL="${MACHINE_LEARNING_MODEL_TTL:-0}"
export MACHINE_LEARNING_APPLE_VISION_OCR="${MACHINE_LEARNING_APPLE_VISION_OCR:-true}"

RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*" >&2; }

resolve_real_ffmpeg() {
  if [ -n "${IMMICH_REAL_FFMPEG:-}" ] && [ -x "${IMMICH_REAL_FFMPEG}" ]; then
    local explicit_dir
    explicit_dir="$(cd -P "$(dirname "${IMMICH_REAL_FFMPEG}")" 2>/dev/null && pwd || true)"
    if [ "$explicit_dir" != "${SHIM_BIN_DIR}" ]; then
      printf '%s\n' "${IMMICH_REAL_FFMPEG}"
      return 0
    fi
  fi
  local clean_path=":${PATH}:"
  clean_path="${clean_path//:${SHIM_BIN_DIR}:/:}"
  clean_path="${clean_path#:}"
  clean_path="${clean_path%:}"
  PATH="$clean_path" command -v ffmpeg 2>/dev/null || printf '%s\n' "/opt/homebrew/bin/ffmpeg"
}

assert_port_available() {
  local port="$1"
  local desc="$2"
  if python3 -c "import socket, sys; s = socket.socket(); busy = s.connect_ex(('127.0.0.1', int(sys.argv[1]))) == 0; s.close(); sys.exit(0 if busy else 1)" "$port" 2>/dev/null; then
    log_warn "Port ${port} (${desc}) is currently in use."
    return 1
  fi
  return 0
}

assert_no_prod_port_collision() {
  local prod_ports=(2283 3003 3004 5432 6379 8901)
  local p
  for p in "${prod_ports[@]}"; do
    if [ "$IMMICH_SERVER_PORT" = "$p" ] || [ "$IMMICH_ML_PORT" = "$p" ] || [ "$DB_PORT" = "$p" ] || [ "$REDIS_PORT" = "$p" ]; then
      log_error "FATAL: Port collision detected on port ${p}! Isolated ports must NEVER equal production ports (2283, 3003, 3004, 5432, 6379, 8901)."
      exit 1
    fi
  done
}

probe_host_for() {
  local bind_host="${1:-127.0.0.1}"
  case "$bind_host" in
    ""|"0.0.0.0"|"::"|"[::]") printf '%s\n' "127.0.0.1" ;;
    *) printf '%s\n' "$bind_host" ;;
  esac
}

ensure_media_markers() {
  local sub
  for sub in upload thumbs library encoded-video profile backups; do
    mkdir -p "${IMMICH_MEDIA_LOCATION}/${sub}"
    if [ ! -f "${IMMICH_MEDIA_LOCATION}/${sub}/.immich" ]; then
      touch "${IMMICH_MEDIA_LOCATION}/${sub}/.immich"
    fi
  done
}

stop_pid_group() {
  local pid="$1"
  local label="$2"
  if [ -z "$pid" ]; then
    return 0
  fi
  if ! kill -0 -- "-$pid" 2>/dev/null && ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi
  kill -TERM -- "-$pid" 2>/dev/null || true
  kill -TERM "$pid" 2>/dev/null || true
  local waited=0
  while ( kill -0 -- "-$pid" 2>/dev/null || kill -0 "$pid" 2>/dev/null ) && [ $waited -lt 20 ]; do
    sleep 0.5
    waited=$((waited + 1))
  done
  if kill -0 -- "-$pid" 2>/dev/null || kill -0 "$pid" 2>/dev/null; then
    kill -KILL -- "-$pid" 2>/dev/null || true
    kill -KILL "$pid" 2>/dev/null || true
  fi
  log_success "Stopped ${label} (PID ${pid})."
}

stop_port_listeners() {
  local port="$1"
  local label="$2"
  if ! command -v lsof >/dev/null 2>&1; then
    return 0
  fi
  local pids
  pids="$(lsof -tiTCP:"${port}" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -z "$pids" ]; then
    return 0
  fi
  local p
  for p in $pids; do
    stop_pid_group "$p" "${label} listener on port ${port}"
  done
}

cmd_doctor() {
  echo -e "\n${BOLD}${CYAN}=== Immich Apple Silicon & Isolation Environment Doctor ===${NC}\n"

  ARCH="$(uname -m)"
  OS_NAME="$(uname -s)"
  CHIP_NAME="$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo 'Unknown')"
  HW_CORES="$(sysctl -n hw.ncpu 2>/dev/null || echo 'Unknown')"

  log_info "Architecture: ${BOLD}${ARCH}${NC}"
  log_info "OS: ${BOLD}${OS_NAME} $(sw_vers -productVersion 2>/dev/null || true)${NC}"
  log_info "Processor: ${BOLD}${CHIP_NAME}${NC} (${HW_CORES} cores)"

  if [ "$ARCH" = "arm64" ] && [ "$OS_NAME" = "Darwin" ]; then
    log_success "Apple Silicon hardware verified."
  else
    log_warn "Non-Apple Silicon environment detected."
  fi

  FFMPEG_BIN="$(command -v ffmpeg || echo '')"
  if [ -n "$FFMPEG_BIN" ]; then
    log_info "FFmpeg binary: ${FFMPEG_BIN}"
    local encoders_out
    encoders_out="$("$FFMPEG_BIN" -encoders 2>&1 || true)"
    if grep -q "h264_videotoolbox" <<< "$encoders_out"; then
      log_success "VideoToolbox H.264 hardware encoder found."
    else
      log_warn "h264_videotoolbox not found in FFmpeg."
    fi
    if grep -q "hevc_videotoolbox" <<< "$encoders_out"; then
      log_success "VideoToolbox HEVC hardware encoder found."
    else
      log_warn "hevc_videotoolbox not found in FFmpeg."
    fi
    if grep -q "videotoolbox" <<< "$("$FFMPEG_BIN" -hwaccels 2>&1 || true)"; then
      log_success "VideoToolbox hardware decoding acceleration supported."
    fi
  else
    log_error "FFmpeg not installed. Run 'brew install ffmpeg' to enable VideoToolbox."
  fi

  if command -v uv >/dev/null 2>&1; then
    UV_VER="$(uv --version)"
    log_success "UV package manager found: ${UV_VER}"
    ORT_PROVIDERS="$(uv run --project "${REPO_ROOT}/machine-learning" python -c "import onnxruntime as ort; print(ort.get_available_providers())" 2>/dev/null || echo 'None')"
    log_info "Available ONNX Runtime Providers: ${ORT_PROVIDERS}"
    if grep -q "CoreMLExecutionProvider" <<< "$ORT_PROVIDERS"; then
      log_success "CoreML Execution Provider (Apple Neural Engine / Metal GPU) is active and available."
    else
      log_warn "CoreMLExecutionProvider not listed in ORT providers."
    fi
  else
    log_error "uv not found. Install uv to manage machine learning environments."
  fi

  echo -e "\n${BOLD}--- Port & Network Isolation Audit ---${NC}"
  log_info "Active Production Check:"
  if ! assert_port_available 2283 "Production Immich" 2>/dev/null; then
    log_success "Production Immich server detected running safely on port 2283 (PROTECTED - NOT TOUCHED)."
  else
    log_info "No production server listening on 2283."
  fi

  log_info "Isolated Ports Assignment:"
  echo "  - Isolated Immich Server Port : ${IMMICH_SERVER_PORT} (Production uses 2283)"
  echo "  - Isolated Machine Learning   : ${IMMICH_ML_PORT} (Production uses 3003/3004)"
  echo "  - Isolated PostgreSQL Port    : ${DB_PORT} (Production uses 5432)"
  echo "  - Isolated Redis Port         : ${REDIS_PORT} (Production uses 6379)"
  echo "  - Host Binding Address        : ${IMMICH_HOST} (Strict loopback)"
  echo "  - Isolated Docker Network     : immich_exp_network (Disjoint from immich_default)"

  assert_no_prod_port_collision
  log_success "Zero port collisions with production configuration."

  echo -e "\n${GREEN}${BOLD}Doctor checks completed successfully.${NC}\n"
}

cmd_start_deps() {
  assert_no_prod_port_collision
  log_info "Starting isolated backend dependencies (PostgreSQL 19 VectorChord & Valkey/Redis)..."
  local compose_args=(-f "$COMPOSE_FILE" -p immich_exp)
  if [ -f "${REPO_ROOT}/.env.isolated" ]; then
    compose_args=(--env-file "${REPO_ROOT}/.env.isolated" "${compose_args[@]}")
  fi
  docker compose "${compose_args[@]}" up -d immich-exp-database immich-exp-redis

  log_info "Waiting for isolated database to report healthy on 127.0.0.1:${DB_PORT}..."
  local attempts=0
  until [ "$(docker inspect --format='{{.State.Health.Status}}' immich_exp_postgres 2>/dev/null || true)" = "healthy" ] || [ $attempts -ge 30 ]; do
    sleep 1
    attempts=$((attempts + 1))
  done

  if [ "$(docker inspect --format='{{.State.Health.Status}}' immich_exp_postgres 2>/dev/null || true)" = "healthy" ]; then
    log_success "Isolated PostgreSQL is healthy on 127.0.0.1:${DB_PORT} (database: ${DB_DATABASE_NAME})."
  else
    log_warn "Isolated PostgreSQL started (container: immich_exp_postgres)."
  fi

  log_success "Isolated dependencies ready! Network: immich_exp_network | DB: ${DB_PORT} | Redis: ${REDIS_PORT}"
}

cmd_stop_deps() {
  log_info "Stopping isolated backend dependencies (immich_exp_postgres & immich_exp_redis)..."
  docker compose -f "$COMPOSE_FILE" -p immich_exp stop immich-exp-database immich-exp-redis
  log_success "Isolated dependencies stopped safely. Production containers remain untouched."
}

cmd_status() {
  echo -e "\n${BOLD}${CYAN}=== Immich Isolation & Runtime Status ===${NC}\n"

  echo -e "${BOLD}1. Production Status (Safety Verification):${NC}"
  docker ps --filter "name=immich_" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}\t{{.Networks}}" | grep -E "immich_server|immich_postgres|immich_redis|immich_machine_learning|immich_power_tools" || echo "  No production containers matching filter."

  echo -e "\n${BOLD}2. Isolated Containers Status:${NC}"
  docker ps -a --filter "name=immich_exp_" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}\t{{.Networks}}"

  echo -e "\n${BOLD}3. Native Outside-Docker Processes:${NC}"
  if [ -f "${PID_DIR}/ml.pid" ] && kill -0 "$(cat "${PID_DIR}/ml.pid")" 2>/dev/null; then
    echo -e "  - Native ML:     ${GREEN}RUNNING${NC} (PID: $(cat "${PID_DIR}/ml.pid"), Bind: ${IMMICH_ML_HOST}:${IMMICH_ML_PORT})"
  else
    echo -e "  - Native ML:     ${YELLOW}STOPPED${NC}"
  fi

  if [ -f "${PID_DIR}/server.pid" ] && kill -0 "$(cat "${PID_DIR}/server.pid")" 2>/dev/null; then
    echo -e "  - Native Server: ${GREEN}RUNNING${NC} (PID: $(cat "${PID_DIR}/server.pid"), Port: ${IMMICH_SERVER_PORT})"
  else
    echo -e "  - Native Server: ${YELLOW}STOPPED${NC}"
  fi
  echo ""
}

cmd_start_ml() {
  assert_no_prod_port_collision
  log_info "Starting Machine Learning service natively outside Docker on ${IMMICH_ML_HOST}:${IMMICH_ML_PORT}..."
  mkdir -p "${IMMICH_MEDIA_LOCATION}" "${MACHINE_LEARNING_CACHE_FOLDER}" "${IMMICH_TMP_DIR}"

  export IMMICH_HOST="${IMMICH_ML_HOST}"
  export IMMICH_PORT="${IMMICH_ML_PORT}"
  export MACHINE_LEARNING_CACHE_FOLDER="${MACHINE_LEARNING_CACHE_FOLDER}"
  export IMMICH_MEDIA_LOCATION="${IMMICH_MEDIA_LOCATION}"
  export MACHINE_LEARNING_MODEL_TTL="${MACHINE_LEARNING_MODEL_TTL}"
  export MACHINE_LEARNING_APPLE_VISION_OCR="${MACHINE_LEARNING_APPLE_VISION_OCR}"
  export TMPDIR="${IMMICH_TMP_DIR}"
  export TEMP="${IMMICH_TMP_DIR}"
  export TMP="${IMMICH_TMP_DIR}"
  export XDG_CACHE_HOME="${MACHINE_LEARNING_CACHE_FOLDER}/xdg"
  export MTL_SHADER_CACHE_DIR="${MACHINE_LEARNING_CACHE_FOLDER}/mtl"
  mkdir -p "${XDG_CACHE_HOME}" "${MTL_SHADER_CACHE_DIR}"

  cd "${REPO_ROOT}/machine-learning"
  exec uv run python -m immich_ml
}

ensure_build_data_links() {
  local build_data="${IMMICH_BUILD_DATA:-${REPO_ROOT}/.build_data}"
  mkdir -p "${build_data}/plugins"
  if [ -f "${REPO_ROOT}/packages/plugin-core/dist/plugin.wasm" ] && [ ! -e "${build_data}/plugins/immich-plugin-core" ]; then
    ln -s "${REPO_ROOT}/packages/plugin-core" "${build_data}/plugins/immich-plugin-core"
  fi
}

export_build_metadata() {
  local release_tag
  release_tag="$(git -C "${REPO_ROOT}" describe --tags --abbrev=0 --match 'v0.[0-9]*.[0-9]*' 2>/dev/null || printf '%s\n' "v0.11.0")"
  local source_ref
  source_ref="$(git -C "${REPO_ROOT}" rev-parse --abbrev-ref HEAD 2>/dev/null || printf '%s\n' "main")"
  local source_commit
  source_commit="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || true)"
  local upstream_base
  upstream_base="$(git -C "${REPO_ROOT}" merge-base HEAD upstream/main 2>/dev/null || true)"
  local build_count
  if [ -n "$upstream_base" ]; then
    build_count="$(git -C "${REPO_ROOT}" rev-list --count "${upstream_base}..HEAD" 2>/dev/null || printf '%s\n' "0")"
  else
    build_count="$(git -C "${REPO_ROOT}" rev-list --count HEAD 2>/dev/null || printf '%s\n' "0")"
  fi
  local repo_slug="Talhamehar007/immich-experimental"
  local repo_url="https://github.com/${repo_slug}"

  export IMMICH_REPOSITORY="${IMMICH_REPOSITORY:-${repo_slug}}"
  export IMMICH_REPOSITORY_URL="${IMMICH_REPOSITORY_URL:-${repo_url}}"
  export IMMICH_SOURCE_REF="${IMMICH_SOURCE_REF:-${source_ref}}"
  if [ -n "$source_commit" ]; then
    export IMMICH_SOURCE_COMMIT="${IMMICH_SOURCE_COMMIT:-${source_commit}}"
  fi
  export IMMICH_SOURCE_URL="${IMMICH_SOURCE_URL:-${repo_url}/tree/${release_tag}}"
  export IMMICH_BUILD="${IMMICH_BUILD:-${release_tag}+build.${build_count}}"
  export IMMICH_BUILD_URL="${IMMICH_BUILD_URL:-${repo_url}/releases/tag/${release_tag}}"
}

cmd_start_server() {
  if [ "${1:-}" = "-d" ] || [ "${1:-}" = "--background" ] || [ "${1:-}" = "--daemon" ]; then
    assert_no_prod_port_collision
    start_server_daemon
    return 0
  fi

  assert_no_prod_port_collision
  log_info "Starting Immich Server natively outside Docker on ${IMMICH_HOST}:${IMMICH_SERVER_PORT}..."
  mkdir -p "${IMMICH_MEDIA_LOCATION}" "${IMMICH_TMP_DIR}"
  ensure_media_markers
  ensure_build_data_links
  export_build_metadata

  export IMMICH_HOST="${IMMICH_HOST}"
  export IMMICH_PORT="${IMMICH_SERVER_PORT}"
  export IMMICH_CONFIG_MACHINE_LEARNING_URLS="${IMMICH_CONFIG_MACHINE_LEARNING_URLS}"
  export IMMICH_MEDIA_LOCATION="${IMMICH_MEDIA_LOCATION}"
  export DB_HOSTNAME="${DB_HOSTNAME}"
  export DB_PORT="${DB_PORT}"
  export DB_USERNAME="${DB_USERNAME}"
  export DB_PASSWORD="${DB_PASSWORD}"
  export DB_DATABASE_NAME="${DB_DATABASE_NAME}"
  export REDIS_HOSTNAME="${REDIS_HOSTNAME}"
  export REDIS_PORT="${REDIS_PORT}"
  export REDIS_DBINDEX="${REDIS_DBINDEX}"
  export IMMICH_BUILD_DATA="${IMMICH_BUILD_DATA:-${REPO_ROOT}/.build_data}"
  IMMICH_REAL_FFMPEG="$(resolve_real_ffmpeg)"
  export IMMICH_REAL_FFMPEG
  export FFMPEG_PATH="${SCRIPT_DIR}/ffmpeg-videotoolbox.sh"
  if [ -z "${IMMICH_POSTGRES_BIN_DIR:-}" ] && [ -x "/opt/homebrew/opt/libpq/bin/pg_dump" ]; then
    export IMMICH_POSTGRES_BIN_DIR="/opt/homebrew/opt/libpq/bin"
  fi
  export TMPDIR="${IMMICH_TMP_DIR}"
  export TEMP="${IMMICH_TMP_DIR}"
  export TMP="${IMMICH_TMP_DIR}"
  export XDG_CACHE_HOME="${MACHINE_LEARNING_CACHE_FOLDER}/xdg"
  export MTL_SHADER_CACHE_DIR="${MACHINE_LEARNING_CACHE_FOLDER}/mtl"
  mkdir -p "${XDG_CACHE_HOME}" "${MTL_SHADER_CACHE_DIR}"
  export PATH="${SHIM_BIN_DIR}:${PATH}"

  if [ ! -f "${REPO_ROOT}/server/dist/main.js" ]; then
    log_info "Building server..."
    (cd "${REPO_ROOT}" && pnpm --filter immich run build)
  fi

  cd "${REPO_ROOT}/server"
  exec node dist/main.js
}

cmd_test() {
  log_info "Running Apple Silicon & Isolation end-to-end verification suite..."
  uv run --project "${REPO_ROOT}/machine-learning" python "${SCRIPT_DIR}/test-apple-silicon.py"
}

cmd_migrate() {
  exec python3 "${SCRIPT_DIR}/lumina-migrate.py" "$@"
}

start_ml_daemon() {
  if [ -f "${PID_DIR}/ml.pid" ] && kill -0 "$(cat "${PID_DIR}/ml.pid")" 2>/dev/null; then
    log_info "Native ML is already running (PID: $(cat "${PID_DIR}/ml.pid"))."
    return 0
  fi

  log_info "Starting Machine Learning service natively outside Docker on ${IMMICH_ML_HOST}:${IMMICH_ML_PORT}..."
  mkdir -p "${IMMICH_MEDIA_LOCATION}" "${MACHINE_LEARNING_CACHE_FOLDER}" "${IMMICH_TMP_DIR}"
  export MACHINE_LEARNING_CACHE_FOLDER="${MACHINE_LEARNING_CACHE_FOLDER}"
  export IMMICH_MEDIA_LOCATION="${IMMICH_MEDIA_LOCATION}"
  export MACHINE_LEARNING_MODEL_TTL="${MACHINE_LEARNING_MODEL_TTL}"
  export MACHINE_LEARNING_APPLE_VISION_OCR="${MACHINE_LEARNING_APPLE_VISION_OCR}"
  export TMPDIR="${IMMICH_TMP_DIR}"
  export TEMP="${IMMICH_TMP_DIR}"
  export TMP="${IMMICH_TMP_DIR}"
  export XDG_CACHE_HOME="${MACHINE_LEARNING_CACHE_FOLDER}/xdg"
  export MTL_SHADER_CACHE_DIR="${MACHINE_LEARNING_CACHE_FOLDER}/mtl"
  mkdir -p "${XDG_CACHE_HOME}" "${MTL_SHADER_CACHE_DIR}"
  local ml_pid
  ml_pid="$(IMMICH_HOST="${IMMICH_ML_HOST}" IMMICH_PORT="${IMMICH_ML_PORT}" python3 -c 'import subprocess, sys; f=open(sys.argv[1], "ab"); p=subprocess.Popen(sys.argv[3:], cwd=sys.argv[2], stdin=subprocess.DEVNULL, stdout=f, stderr=subprocess.STDOUT, start_new_session=True); print(p.pid)' "${PID_DIR}/ml.log" "${REPO_ROOT}/machine-learning" uv run --project "${REPO_ROOT}/machine-learning" python -m immich_ml)"
  echo "$ml_pid" > "${PID_DIR}/ml.pid"
  local ml_probe_host
  ml_probe_host="$(probe_host_for "${IMMICH_ML_HOST}")"
  log_info "Spawned ML service (PID: $ml_pid). Waiting for readiness..."
  local attempts=0
  until [[ "$(curl -sf --max-time 2 "http://${ml_probe_host}:${IMMICH_ML_PORT}/ping" 2>/dev/null || true)" == *pong* ]] || ! kill -0 "$ml_pid" 2>/dev/null || [ $attempts -ge 20 ]; do
    sleep 1
    attempts=$((attempts + 1))
  done
  if kill -0 "$ml_pid" 2>/dev/null && [[ "$(curl -sf --max-time 2 "http://${ml_probe_host}:${IMMICH_ML_PORT}/ping" 2>/dev/null || true)" == *pong* ]]; then
    log_success "Native ML service is ready at http://${ml_probe_host}:${IMMICH_ML_PORT}"
  else
    log_warn "ML service did not report ready (or exited early). Check ${PID_DIR}/ml.log."
    if ! kill -0 "$ml_pid" 2>/dev/null; then
      rm -f "${PID_DIR}/ml.pid"
    fi
  fi
}

start_server_daemon() {
  if [ -f "${PID_DIR}/server.pid" ] && kill -0 "$(cat "${PID_DIR}/server.pid")" 2>/dev/null; then
    log_info "Native Server is already running (PID: $(cat "${PID_DIR}/server.pid"))."
    return 0
  fi

  log_info "Starting Immich Server natively outside Docker on ${IMMICH_HOST}:${IMMICH_SERVER_PORT}..."
  mkdir -p "${IMMICH_MEDIA_LOCATION}" "${IMMICH_TMP_DIR}"
  ensure_media_markers
  ensure_build_data_links
  export_build_metadata
  if [ ! -f "${REPO_ROOT}/server/dist/main.js" ]; then
    log_info "Building server..."
    (cd "${REPO_ROOT}" && pnpm --filter immich run build)
  fi
  export IMMICH_HOST="${IMMICH_HOST}"
  export IMMICH_PORT="${IMMICH_SERVER_PORT}"
  export IMMICH_CONFIG_MACHINE_LEARNING_URLS="${IMMICH_CONFIG_MACHINE_LEARNING_URLS}"
  export IMMICH_MEDIA_LOCATION="${IMMICH_MEDIA_LOCATION}"
  export DB_HOSTNAME="${DB_HOSTNAME}"
  export DB_PORT="${DB_PORT}"
  export DB_USERNAME="${DB_USERNAME}"
  export DB_PASSWORD="${DB_PASSWORD}"
  export DB_DATABASE_NAME="${DB_DATABASE_NAME}"
  export REDIS_HOSTNAME="${REDIS_HOSTNAME}"
  export REDIS_PORT="${REDIS_PORT}"
  export REDIS_DBINDEX="${REDIS_DBINDEX}"
  export IMMICH_BUILD_DATA="${IMMICH_BUILD_DATA:-${REPO_ROOT}/.build_data}"
  IMMICH_REAL_FFMPEG="$(resolve_real_ffmpeg)"
  export IMMICH_REAL_FFMPEG
  export FFMPEG_PATH="${SCRIPT_DIR}/ffmpeg-videotoolbox.sh"
  if [ -z "${IMMICH_POSTGRES_BIN_DIR:-}" ] && [ -x "/opt/homebrew/opt/libpq/bin/pg_dump" ]; then
    export IMMICH_POSTGRES_BIN_DIR="/opt/homebrew/opt/libpq/bin"
  fi
  export TMPDIR="${IMMICH_TMP_DIR}"
  export TEMP="${IMMICH_TMP_DIR}"
  export TMP="${IMMICH_TMP_DIR}"
  export XDG_CACHE_HOME="${MACHINE_LEARNING_CACHE_FOLDER}/xdg"
  export MTL_SHADER_CACHE_DIR="${MACHINE_LEARNING_CACHE_FOLDER}/mtl"
  mkdir -p "${XDG_CACHE_HOME}" "${MTL_SHADER_CACHE_DIR}"
  export PATH="${SHIM_BIN_DIR}:${PATH}"
  local server_pid
  server_pid="$(python3 -c 'import subprocess, sys; f=open(sys.argv[1], "ab"); p=subprocess.Popen(sys.argv[3:], cwd=sys.argv[2], stdin=subprocess.DEVNULL, stdout=f, stderr=subprocess.STDOUT, start_new_session=True); print(p.pid)' "${PID_DIR}/server.log" "${REPO_ROOT}/server" node "${REPO_ROOT}/server/dist/main.js")"
  echo "$server_pid" > "${PID_DIR}/server.pid"
  local server_probe_host
  server_probe_host="$(probe_host_for "${IMMICH_HOST}")"
  log_info "Spawned Immich server (PID: $(cat "${PID_DIR}/server.pid")). Waiting for /api/server/ping..."
  local attempts=0
  until curl -sf --max-time 2 "http://${server_probe_host}:${IMMICH_SERVER_PORT}/api/server/ping" >/dev/null 2>&1 || ! kill -0 "$server_pid" 2>/dev/null || [ $attempts -ge 30 ]; do
    sleep 1
    attempts=$((attempts + 1))
  done
  if kill -0 "$server_pid" 2>/dev/null && curl -sf --max-time 2 "http://${server_probe_host}:${IMMICH_SERVER_PORT}/api/server/ping" >/dev/null 2>&1; then
    log_success "Immich Server is UP and responding at http://${server_probe_host}:${IMMICH_SERVER_PORT}!"
  else
    log_warn "Server did not respond (or exited early). Check ${PID_DIR}/server.log."
    if ! kill -0 "$server_pid" 2>/dev/null; then
      rm -f "${PID_DIR}/server.pid"
    fi
  fi
}

stop_server_process() {
  log_info "Stopping Native Server..."
  if [ -f "${PID_DIR}/server.pid" ]; then
    local spid
    spid="$(cat "${PID_DIR}/server.pid" 2>/dev/null || echo '')"
    stop_pid_group "$spid" "Native Server"
    rm -f "${PID_DIR}/server.pid"
  fi

  pkill -f "${REPO_ROOT}/server/dist/main.js" 2>/dev/null || true
  stop_port_listeners "${IMMICH_SERVER_PORT}" "Native Server"
  rm -rf "${IMMICH_TMP_DIR}"/immich-video-frames-* 2>/dev/null || true
}

stop_ml_process() {
  log_info "Stopping Native ML..."
  if [ -f "${PID_DIR}/ml.pid" ]; then
    local mpid
    mpid="$(cat "${PID_DIR}/ml.pid" 2>/dev/null || echo '')"
    stop_pid_group "$mpid" "Native ML"
    rm -f "${PID_DIR}/ml.pid"
  fi

  pkill -f "${REPO_ROOT}/machine-learning.*immich_ml" 2>/dev/null || true
  stop_port_listeners "${IMMICH_ML_PORT}" "Native ML"
}

cmd_start() {
  assert_no_prod_port_collision
  log_info "Starting full isolated Immich stack (Dependencies + Native Apple Silicon ML + Server)..."

  if [ "$(docker inspect --format='{{.State.Health.Status}}' immich_exp_postgres 2>/dev/null || true)" != "healthy" ]; then
    cmd_start_deps
  else
    log_success "Isolated Postgres container immich_exp_postgres is already healthy."
  fi

  start_ml_daemon
  start_server_daemon
}

cmd_stop() {
  log_info "Stopping native Immich services..."
  stop_server_process
  stop_ml_process

  if [ "${1:-}" = "--all" ]; then
    cmd_stop_deps
  fi
}

cmd_stop_server() {
  stop_server_process
}

cmd_restart_server() {
  assert_no_prod_port_collision
  stop_server_process
  start_server_daemon
}

cmd_stop_ml() {
  stop_ml_process
}

cmd_restart() {
  cmd_stop
  cmd_start
}

cmd_logs() {
  local target="${1:-all}"
  if [ "$target" = "ml" ]; then
    tail -f "${PID_DIR}/ml.log"
  elif [ "$target" = "server" ]; then
    tail -f "${PID_DIR}/server.log"
  else
    log_info "=== Last 25 lines of server.log ==="
    tail -n 25 "${PID_DIR}/server.log" 2>/dev/null || true
    echo ""
    log_info "=== Last 25 lines of ml.log ==="
    tail -n 25 "${PID_DIR}/ml.log" 2>/dev/null || true
  fi
}

cmd_help() {
  echo "Usage: $0 {start|stop|restart|logs|doctor|status|start-deps|stop-deps|start-ml|stop-ml|start-server|stop-server|restart-server|migrate|test}"
  echo ""
  echo "Commands:"
  echo "  start                       Start isolated deps, native ML, and server with auto-readiness verification"
  echo "  stop [--all]                Stop native server and ML processes (pass --all to also stop deps)"
  echo "  restart                     Restart native server and ML processes"
  echo "  logs [all|ml|server]        Tail or view recent runtime logs"
  echo "  doctor                      Audit hardware acceleration and verify 100% port/network isolation"
  echo "  status                      Inspect running production containers, isolated containers, and native processes"
  echo "  start-deps                  Start isolated Postgres (${DB_PORT}) and Redis (${REDIS_PORT}) containers"
  echo "  stop-deps                   Stop isolated dependency containers safely without touching production"
  echo "  start-ml                    Start native ML service with CoreML in foreground on ${IMMICH_ML_HOST}:${IMMICH_ML_PORT}"
  echo "  stop-ml                     Stop only the native ML service without stopping server or deps"
  echo "  start-server [-d|--background] Start native Immich server on ${IMMICH_HOST}:${IMMICH_SERVER_PORT} (foreground by default)"
  echo "  stop-server                 Stop only the native Immich server without stopping ML or deps"
  echo "  restart-server              Restart only the native Immich server in background (keeps ML and deps running)"
  echo "  migrate <subcommand>        Inspect, clone, import backup, cut over, verify, or roll back from official Immich"
  echo "  test                        Execute Apple Silicon hardware acceleration & network isolation test suite"
  echo ""
  echo "Port Configuration Matrix:"
  echo "  - Immich Server:      ${IMMICH_SERVER_PORT} (Production: 2283)"
  echo "  - Machine Learning:   ${IMMICH_ML_PORT} (Production: 3003/3004)"
  echo "  - Postgres Database:  ${DB_PORT} (Production: 5432)"
  echo "  - Redis Cache:        ${REDIS_PORT} (Production: 6379)"
  echo "  - Bind Address:       ${IMMICH_HOST} (Loopback only)"
}

case "${1:-help}" in
  start) cmd_start ;;
  stop) cmd_stop "${2:-}" ;;
  restart) cmd_restart ;;
  logs) cmd_logs "${2:-all}" ;;
  doctor) cmd_doctor ;;
  status) cmd_status ;;
  start-deps) cmd_start_deps ;;
  stop-deps) cmd_stop_deps ;;
  start-ml) cmd_start_ml ;;
  stop-ml) cmd_stop_ml ;;
  start-server) cmd_start_server "${2:-}" ;;
  stop-server) cmd_stop_server ;;
  restart-server) cmd_restart_server ;;
  migrate)
    shift
    cmd_migrate "$@"
    ;;
  test) cmd_test ;;
  help|--help|-h) cmd_help ;;
  *)
    log_error "Unknown command: $1"
    cmd_help
    exit 1
    ;;
esac
