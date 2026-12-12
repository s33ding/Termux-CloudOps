# Home server (nginx on Termux)

Hello world page served by nginx from the phone, on the home Wi-Fi.

```
bash setup_nginx.sh        # inside Termux
```
Open `http://<phone-ip>:8080` from any device on the same network (currently `http://192.168.15.30:8080`).

- Port 8080, because Termux has no root and cannot bind ports below 1024.
- `termux-wake-lock` keeps Android from killing it when the screen is off.
- After a phone reboot nginx is not restarted. Run `nginx` again, or install Termux:Boot from F-Droid to automate it.
- Stop: `nginx -s stop`. Reload after edits: `nginx -s reload`.
