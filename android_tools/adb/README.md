# adb

## On the PC
```
./install_pc.sh
adb devices          # phone must be listed as "device"
adb shell            # shell on the phone
```

## In Termux (phone controlling itself)
```
bash ../../termux/termux_setup.sh   # see termux/README.md
```
Connect adb to the same phone over TCP:
- Android 11+: Developer options > Wireless debugging > "Pair device with pairing code", then
  `adb pair localhost:<pair-port>` and `adb connect localhost:<port>`.
- Older Android (for example 8.0): from the PC, once per boot, run `adb tcpip 5555`.
  Then in Termux run `adb connect localhost:5555`.

## Useful commands
```
adb shell pm list packages -3        # user-installed apps
adb shell pm list packages           # all apps
adb install app.apk
adb pull /sdcard/file .
adb exec-out screencap -p > screen.png
```
