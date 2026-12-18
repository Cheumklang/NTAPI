#!/usr/bin/env bash
# NTAPI — Linux launcher
# เปิดแบบผู้ใช้ปกติทันที ไม่ถามสิทธิ์ (ทางลัด/เมนูแอปกดแล้วเข้าได้เลย)
# ใช้ NTAPI_MODE=root เมื่อต้องการเปิดด้วยสิทธิ์ผู้ดูแลระบบ (ไม่ถาม)

set -u

# หาโฟลเดอร์ app จากตำแหน่งของสคริปต์นี้เอง ใช้ได้ทุกเครื่อง/ทุกชื่อผู้ใช้
ROOT="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
APP="$ROOT/app"
ELECTRON="$APP/node_modules/electron/dist/electron"

if [ ! -x "$ELECTRON" ]; then
  zenity --error --title="NTAPI" --text="ไม่พบ Electron ที่\n$ELECTRON" 2>/dev/null
  echo "missing electron: $ELECTRON" >&2
  exit 1
fi

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

# GNOME gives a window its dock icon by matching the window's app id (Wayland) or
# WM_CLASS (X11) to a desktop entry it knows about. An entry sitting on the
# Desktop is not one of them: the shell searches ~/.local/share/applications and
# /usr/share/applications, and a window with no entry there gets no icon at all.
# So the entry is written on every launch (only when it is out of date) and it
# names the same `ntapi` id the window is started with below.
install_desktop_entry() {
  [ "$(id -u)" = "0" ] && return 0
  dir="$HOME/.local/share/applications"
  file="$dir/ntapi.desktop"
  mkdir -p "$dir" 2>/dev/null || return 0
  want=$(printf '%s\n' \
    '[Desktop Entry]' \
    'Type=Application' \
    'Version=1.0' \
    'Name=NTAPI' \
    'GenericName=Free AI Hub' \
    'Comment=รวม AI ที่มีโควตาฟรีไว้ในที่เดียว (รันจากซอร์สบน Linux)' \
    "Exec=$SELF" \
    "TryExec=$SELF" \
    "Path=$APP" \
    "Icon=$APP/build/icon.png" \
    'Terminal=false' \
    'StartupNotify=true' \
    'StartupWMClass=ntapi' \
    'Categories=Network;Chat;' \
    'Keywords=AI;Chat;NTAPI;')
  if [ -f "$file" ] && [ "$(cat "$file" 2>/dev/null)" = "$want" ]; then
    return 0
  fi
  printf '%s\n' "$want" >"$file" 2>/dev/null || return 0
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$dir" >/dev/null 2>&1
  return 0
}
install_desktop_entry

mode="${NTAPI_MODE:-normal}"

case "$mode" in
  normal)
    # --class/--name are what the window reports as its identity, and they match
    # StartupWMClass in the desktop entry installed above.
    exec "$ELECTRON" --no-sandbox --password-store=basic --class=ntapi --name=ntapi "$APP"
    ;;
  root)
    # pkexec ล้าง environment ทิ้ง จึงต้องหาที่ทางไป session ของผู้ใช้เอง
    run_dir="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
    wl="${WAYLAND_DISPLAY:-}"
    [ -z "$wl" ] && wl="$(cd "$run_dir" 2>/dev/null && ls wayland-[0-9]* 2>/dev/null | head -1)"
    xauth="${XAUTHORITY:-}"
    if [ -z "$xauth" ] || [ ! -r "$xauth" ]; then
      xauth="$(ls "$run_dir"/.mutter-Xwaylandauth.* 2>/dev/null | head -1)"
    fi

    # แชท/ประวัติ/prefs อยู่ที่ data root -> ชี้ไปชุดเดียวกับโหมดปกติ
    # ส่วนโปรไฟล์ Chromium แยกไว้ที่ /root เพื่อไม่ให้ชน single-instance lock
    # และเมื่อแอปปิด ให้คืน ownership ไฟล์ที่ root เขียน ให้ผู้ใช้ที่เปิดใช้ต่อได้
    owner="$(id -un):$(id -gn)"
    user_home="$HOME"
    data_dir="${NTAPI_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/ntapi}"
    exec pkexec env \
      DISPLAY="${DISPLAY:-:0}" \
      XAUTHORITY="$xauth" \
      XDG_RUNTIME_DIR="$run_dir" \
      WAYLAND_DISPLAY="$wl" \
      NTAPI_DATA_DIR="$data_dir" \
      NTAPI_OWNER="$owner" \
      NTAPI_USER_HOME="$user_home" \
      /bin/sh -c '
        chown -R "$NTAPI_OWNER" "$NTAPI_DATA_DIR" 2>/dev/null
        HOME="$NTAPI_USER_HOME"; export HOME
        # profile folder renamed FreePi -> NTAPI: copy the old one once
        [ -d /root/.config/FreePi ] && [ ! -e /root/.config/NTAPI ] && cp -a /root/.config/FreePi /root/.config/NTAPI
        "$1" --no-sandbox --password-store=basic --user-data-dir=/root/.config/NTAPI ${3:+--ozone-platform=wayland} "$2"
        rc=$?
        chown -R "$NTAPI_OWNER" "$NTAPI_DATA_DIR" 2>/dev/null || echo "NTAPI: chown data root failed" >&2
        exit $rc
      ' sh "$ELECTRON" "$APP" "$wl"
    ;;
  *)
    echo "unknown mode: $mode" >&2
    exit 2
    ;;
esac
