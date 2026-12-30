#!/usr/bin/env bash
# VideoToolbox FFmpeg Hardware Acceleration Wrapper for Apple Silicon
# Translates software encoder arguments into Apple VideoToolbox hardware encoders.

set -euo pipefail

if [ "${IMMICH_VT_WRAPPER_ACTIVE:-0}" = "1" ]; then
  echo "Error: recursive invocation of ffmpeg-videotoolbox.sh detected" >&2
  exit 1
fi

resolve_real_path() {
  local target="$1"
  local dir
  while [ -L "$target" ]; do
    dir="$(cd -P "$(dirname "$target")" && pwd)"
    target="$(readlink "$target")"
    [[ "$target" != /* ]] && target="${dir}/${target}"
  done
  dir="$(cd -P "$(dirname "$target")" && pwd)"
  printf '%s/%s\n' "$dir" "$(basename "$target")"
}

SELF_REAL="$(resolve_real_path "${BASH_SOURCE[0]}")"
SELF_DIR="$(dirname "$SELF_REAL")"
SHIM_BIN_DIR="${SELF_DIR}/bin"

is_self_or_shim() {
  local candidate_real="$1"
  [ "$candidate_real" = "$SELF_REAL" ] && return 0
  [ "$candidate_real" = "${SHIM_BIN_DIR}/ffmpeg" ] && return 0
  if [ -n "${IMMICH_FFMPEG_SHIM_SELF:-}" ] && [ "$candidate_real" = "$IMMICH_FFMPEG_SHIM_SELF" ]; then
    return 0
  fi
  case "$candidate_real" in
    "${SHIM_BIN_DIR}"/*) return 0 ;;
  esac
  return 1
}

find_real_ffmpeg() {
  if [ -n "${IMMICH_REAL_FFMPEG:-}" ]; then
    local explicit_real
    explicit_real="$(resolve_real_path "$IMMICH_REAL_FFMPEG")"
    if ! is_self_or_shim "$explicit_real"; then
      printf '%s\n' "$IMMICH_REAL_FFMPEG"
      return 0
    fi
  fi
  local IFS=':'
  local dir candidate candidate_real
  for dir in $PATH; do
    [ -z "$dir" ] && continue
    candidate="${dir%/}/ffmpeg"
    if [ -x "$candidate" ] && [ ! -d "$candidate" ]; then
      candidate_real="$(resolve_real_path "$candidate")"
      if ! is_self_or_shim "$candidate_real"; then
        printf '%s\n' "$candidate"
        return 0
      fi
    fi
  done
  printf '%s\n' "/opt/homebrew/bin/ffmpeg"
}

REAL_FFMPEG="$(find_real_ffmpeg)"

if [ ! -x "$REAL_FFMPEG" ]; then
  echo "Error: ffmpeg binary not found at $REAL_FFMPEG" >&2
  exit 1
fi

crf_to_vt_quality() {
  awk -v crf="$1" 'BEGIN {
    val = crf + 0;
    if (val < 0) val = 0;
    if (val > 51) val = 51;
    q = int(((51 - val) * 99 + 25.5) / 51) + 1;
    if (q < 1) q = 1;
    if (q > 100) q = 100;
    printf "%d\n", q;
  }'
}

ARGS=("$@")
NEW_ARGS=()

HW_DECODE="${IMMICH_VT_HW_DECODE:-true}"
USE_HW_ENCODER=false
HAS_HWACCEL=false
HAS_INPUT=false
IS_LAVFI=false
IS_SINGLE_FRAME=false
IS_IMAGE_PIPE=false
HAS_ALLOW_SW=false
HAS_TAG_V=false

seen_input=false
idx=0
while [ $idx -lt ${#ARGS[@]} ]; do
  arg="${ARGS[$idx]}"
  next="${ARGS[$((idx + 1))]:-}"
  case "$arg" in
    -hwaccel)
      HAS_HWACCEL=true
      idx=$((idx + 2))
      continue
      ;;
    -i)
      HAS_INPUT=true
      seen_input=true
      idx=$((idx + 2))
      continue
      ;;
    -f)
      if [ "$seen_input" = "false" ] && [ "$next" = "lavfi" ]; then
        IS_LAVFI=true
      elif [ "$seen_input" = "true" ] && [ "$next" = "image2pipe" ]; then
        IS_IMAGE_PIPE=true
      fi
      idx=$((idx + 2))
      continue
      ;;
    -frames:v|-vframes)
      if [ "$seen_input" = "true" ] && [ "$next" = "1" ]; then
        IS_SINGLE_FRAME=true
      fi
      idx=$((idx + 2))
      continue
      ;;
    -c:v|-vcodec)
      if [ "$seen_input" = "true" ]; then
        case "$next" in
          h264|libx264|libx264rgb|hevc|libx265|h264_videotoolbox|hevc_videotoolbox)
            USE_HW_ENCODER=true
            ;;
        esac
      fi
      idx=$((idx + 2))
      continue
      ;;
    -allow_sw)
      if [ "$seen_input" = "true" ]; then
        HAS_ALLOW_SW=true
      fi
      idx=$((idx + 2))
      continue
      ;;
    -tag:v|-vtag)
      if [ "$seen_input" = "true" ]; then
        HAS_TAG_V=true
      fi
      idx=$((idx + 2))
      continue
      ;;
  esac
  idx=$((idx + 1))
done

if [ "$HW_DECODE" = "true" ] && [ "$HAS_HWACCEL" = "false" ] && [ "$HAS_INPUT" = "true" ] && [ "$IS_LAVFI" = "false" ] && [ "$IS_SINGLE_FRAME" = "false" ] && [ "$IS_IMAGE_PIPE" = "false" ]; then
  NEW_ARGS+=("-hwaccel" "videotoolbox")
fi

seen_input=false
i=0
while [ $i -lt ${#ARGS[@]} ]; do
  arg="${ARGS[$i]}"
  next="${ARGS[$((i + 1))]:-}"

  case "$arg" in
    -i)
      seen_input=true
      NEW_ARGS+=("$arg" "$next")
      i=$((i + 2))
      continue
      ;;

    -c:v|-vcodec)
      if [ "$seen_input" = "true" ]; then
        case "$next" in
          h264|libx264|libx264rgb)
            NEW_ARGS+=("$arg" "h264_videotoolbox")
            if [ "$HAS_ALLOW_SW" = "false" ]; then
              NEW_ARGS+=("-allow_sw" "1")
              HAS_ALLOW_SW=true
            fi
            i=$((i + 2))
            continue
            ;;
          hevc|libx265)
            NEW_ARGS+=("$arg" "hevc_videotoolbox")
            if [ "$HAS_ALLOW_SW" = "false" ]; then
              NEW_ARGS+=("-allow_sw" "1")
              HAS_ALLOW_SW=true
            fi
            if [ "$HAS_TAG_V" = "false" ]; then
              NEW_ARGS+=("-tag:v" "hvc1")
              HAS_TAG_V=true
            fi
            i=$((i + 2))
            continue
            ;;
          h264_videotoolbox|hevc_videotoolbox)
            NEW_ARGS+=("$arg" "$next")
            if [ "$HAS_ALLOW_SW" = "false" ]; then
              NEW_ARGS+=("-allow_sw" "1")
              HAS_ALLOW_SW=true
            fi
            if [ "$next" = "hevc_videotoolbox" ] && [ "$HAS_TAG_V" = "false" ]; then
              NEW_ARGS+=("-tag:v" "hvc1")
              HAS_TAG_V=true
            fi
            i=$((i + 2))
            continue
            ;;
        esac
      fi
      ;;

    -preset|-x264-params|-x265-params|-svtav1-params)
      if [ "$seen_input" = "true" ] && [ "$USE_HW_ENCODER" = "true" ]; then
        i=$((i + 2))
        continue
      fi
      ;;

    -crf)
      if [ "$seen_input" = "true" ] && [ "$USE_HW_ENCODER" = "true" ]; then
        crf_val="${next:-23}"
        vt_q="$(crf_to_vt_quality "$crf_val")"
        NEW_ARGS+=("-q:v" "$vt_q")
        i=$((i + 2))
        continue
      fi
      ;;

    -vf|-filter:v|-filter_complex)
      if [[ "$next" == *"tonemapx="* ]]; then
        if [[ "$next" == *"p=bt2020"* ]] || [[ "$next" == *"format=yuv420p10le"* ]]; then
          next="$(printf '%s' "$next" | sed -E 's/tonemapx=[^,;[]*/format=yuv420p10le/g')"
        else
          next="$(printf '%s' "$next" | sed -E 's/tonemapx=[^,;[]*/sidedata=mode=delete,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709/g')"
          NEW_ARGS+=("-color_primaries" "bt709" "-color_trc" "bt709" "-colorspace" "bt709")
        fi
      fi
      NEW_ARGS+=("$arg" "$next")
      i=$((i + 2))
      continue
      ;;
  esac

  NEW_ARGS+=("$arg")
  i=$((i + 1))
done

if [ ${#NEW_ARGS[@]} -gt 0 ]; then
  last_idx=$((${#NEW_ARGS[@]} - 1))
  prev_arg=""
  if [ $last_idx -gt 0 ]; then
    prev_arg="${NEW_ARGS[$((last_idx - 1))]}"
  fi
  out_arg="${NEW_ARGS[$last_idx]}"
  out_arg_lower="$(printf '%s' "$out_arg" | tr '[:upper:]' '[:lower:]')"
  if [ "$prev_arg" != "-i" ] && [[ "$out_arg_lower" == *.webp ]]; then
    CWEBP_BIN="${IMMICH_CWEBP:-$(command -v cwebp || echo "/opt/homebrew/bin/cwebp")}"
    if [ -x "$CWEBP_BIN" ] && ! grep -q "libwebp" <<< "$(IMMICH_VT_WRAPPER_ACTIVE=1 "$REAL_FFMPEG" -hide_banner -encoders 2>/dev/null || true)"; then
      tmp_png="${out_arg}.tmp.$$.png"
      WEBP_PNG_ARGS=()
      j=0
      while [ $j -lt $last_idx ]; do
        warg="${NEW_ARGS[$j]}"
        wnext="${NEW_ARGS[$((j + 1))]:-}"
        case "$warg" in
          -c:v|-vcodec)
            if [ "$wnext" = "libwebp" ] || [ "$wnext" = "libwebp_anim" ]; then
              j=$((j + 2))
              continue
            fi
            ;;
          -f)
            if [ "$wnext" = "webp" ]; then
              j=$((j + 2))
              continue
            fi
            ;;
          -quality|-lossless|-compression_level)
            j=$((j + 2))
            continue
            ;;
        esac
        WEBP_PNG_ARGS+=("$warg")
        j=$((j + 1))
      done
      WEBP_PNG_ARGS+=("$tmp_png")
      trap 'rm -f "$tmp_png"' EXIT
      IMMICH_VT_WRAPPER_ACTIVE=1 "$REAL_FFMPEG" "${WEBP_PNG_ARGS[@]}"
      "$CWEBP_BIN" -quiet -q 85 "$tmp_png" -o "$out_arg"
      rm -f "$tmp_png"
      exit 0
    fi
  fi
fi

IMMICH_VT_WRAPPER_ACTIVE=1 exec "$REAL_FFMPEG" ${NEW_ARGS[@]+"${NEW_ARGS[@]}"}
