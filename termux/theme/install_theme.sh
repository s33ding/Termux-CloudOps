#!/data/data/com.termux/files/usr/bin/bash
# Proton-style dark theme for Termux + htop tuned for the phone + htop F-keys on the extra keys row.
# Safe to re-run. Backups: ~/.termux/*.bak-<time>, ~/.config/htop/htoprc.bak-<time>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
ts="$(date +%Y%m%d%H%M%S)"
mkdir -p ~/.termux ~/.config/htop

[ -f ~/.termux/colors.properties ] && cp -p ~/.termux/colors.properties ~/.termux/colors.properties.bak-$ts
cp "$here/colors.properties" ~/.termux/colors.properties

[ -f ~/.config/htop/htoprc ] && cp -p ~/.config/htop/htoprc ~/.config/htop/htoprc.bak-$ts
cp "$here/htoprc" ~/.config/htop/htoprc

P=~/.termux/termux.properties
touch "$P"; cp -p "$P" "$P.bak-$ts"
python - "$P" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
block = """# --- added by install_theme.sh: default keys + htop F-keys row ---
extra-keys = [ \\
  ['ESC','/','-','HOME','UP','END','PGUP'], \\
  ['TAB','CTRL','ALT','LEFT','DOWN','RIGHT','PGDN'], \\
  ['F2','F3','F4','F5','F6','F9','F10'] \\
]
terminal-cursor-style = bar
# --- end install_theme.sh ---
"""
s = re.sub(r"# --- added by install_theme\.sh.*?# --- end install_theme\.sh ---\n", "", s, flags=re.S)
open(p, "w").write(s.rstrip("\n") + "\n\n" + block)
PY
command -v termux-reload-settings >/dev/null && termux-reload-settings || true
echo "Theme applied. If the colors did not change, close and reopen Termux."
echo "htop: F2 setup  F3 search  F4 filter  F5 tree  F6 sort  F9 kill  F10 quit (or tap the bottom bar)."
