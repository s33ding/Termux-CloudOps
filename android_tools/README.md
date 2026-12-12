# Android tools (PC side)

Tools used from the computer to manage the phone over USB with `adb`.

- [scrcpy](https://github.com/Genymobile/scrcpy): mirror and control the phone screen.
- [UAD-ng](https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation): remove bloatware apps through `adb`.

## Setup
1. On the phone: Settings > About phone > tap "Build number" 7 times, then enable **USB debugging** in Developer options.
2. Connect by USB and accept the debugging prompt on the phone.
3. On the PC: `./install_android_tools.sh` (installs adb and scrcpy, downloads UAD-ng with checksum verification to `~/.local/bin/uad-ng`).
4. Check that the phone is listed as `device`: `adb devices`.

## Use
```
scrcpy      # mirror the screen
uad-ng      # open the debloater
```

## UAD-ng notes
- Start with the **Recommended** packages. Avoid **Expert** and **Unsafe** unless you know what the package does.
- Removal uses `pm uninstall --user 0`, so a factory reset restores the apps.
- Turn on backup in UAD-ng settings before removing anything.
