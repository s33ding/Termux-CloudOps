# Termux setup (run on the phone)

| File | What it does |
|---|---|
| `termux_setup.sh` | Full upgrade, base tools (openssh, git, python, jq, termux-api, android-tools), starts sshd on port 8022. Set `PUBKEY="ssh-ed25519 ..."` to authorize a PC key. |
| `configuring_termux.sh` | Original setup: python, pip, awscli, `aws configure`, vim, openssh. |
| `create_bashrc.sh` + `my_bashrc.txt` | Install the custom `~/.bashrc`. |
| `con_termux.sh` | Print the SSH command from a JSON file pointed to by `$TERMUX_CRED`. |

```
bash termux_setup.sh
```
