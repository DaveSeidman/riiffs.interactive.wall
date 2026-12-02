# Stream Deck cues for the live wall

Run the live wall with `npm run dev`. The live wall Mac already has its cue listener enabled in `.env.local`. For another wall computer, set `LUNAR_CUE_TOKEN` to a private random token to enable the listener, and set `LUNAR_CUE_HOST` to its show LAN address. The wall page and OBS can keep using `http://localhost:8081`.

```dotenv
LUNAR_CUE_TOKEN=replace-with-a-private-random-token
LUNAR_CUE_HOST=192.168.1.118
```

## Configure Companion on the Windows PC

1. Install and launch [Bitfocus Companion](https://bitfocus.io/companion). Open its admin page and confirm the USB Stream Deck appears under **Surfaces**. If it is missing, close the Elgato Stream Deck app and click **Rescan USB**. [Companion surface guide](https://companion.free/user-guide/v5.1/config/surfaces/)
2. Open **Connections**, search for **Generic: HTTP Requests**, add it, and install the module if prompted. Name the connection `Lunar Wall` and save. Leave **Base URL** empty because the actions use full URLs. [HTTP module guide](https://github.com/bitfocus/companion-module-generic-http/blob/master/companion/HELP.md)
3. Open **Buttons**, choose a page the Stream Deck is displaying, and select an empty slot. Create a regular button and add the label `PULSE`. Under **Press actions**, add the **GET** action from `Lunar Wall` and paste the Pulse URL into **URL / URI**. Leave headers empty. [Companion actions guide](https://companion.free/user-guide/v5.1/config/buttons/creating/actions/)
4. Repeat with a second button labeled `BLUSH` and its corresponding URL. The addresses below are for the current wall Mac.

| Button | URL |
| --- | --- |
| Pulse | `http://192.168.1.118:8781/cue/pulse` |
| Blush | `http://192.168.1.118:8781/cue/blush` |

5. Press each physical button and watch the wall transition. A `202` response acknowledges the cue. The wall stays in its current mode until another cue or an operator presses **M** in the focused wall view. In OBS, focus the browser source via **Interact** before pressing **M**. The wall Mac saves the last mode and skeleton visibility in `.lunar-wall-settings.local.json` and restores them after a restart.

## Check the network from Windows

```powershell
curl.exe -I --max-time 3 http://192.168.1.118:8781/cue/blush
```

`405 Method Not Allowed` with `Allow: GET, POST` confirms that Windows reached the listener without firing a cue. If it times out, verify the Mac's active LAN address, the firewall on TCP port `8781`, and whether the network allows wired clients to reach Wi-Fi clients.
