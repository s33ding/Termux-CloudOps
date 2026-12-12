# scrcpy

Mirror and control the phone screen from the PC over `adb`. PC only: the Termux package
does not include scrcpy.

```
./install_pc.sh
adb devices
scrcpy             # mirror
scrcpy -w          # keep the phone awake while mirroring
scrcpy -s <serial> # pick a device when several are connected
```
