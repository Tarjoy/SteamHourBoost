<div align="center">

<img src="src/assets/icon.svg" width="84" alt="">

# SteamHourBoost

**Collect playtime in up to 32 Steam games at once, installed or not, while you play something else.**

[**Download for Windows**](https://github.com/Tarjoy/SteamHourBoost/releases/latest) &nbsp;|&nbsp; [Türkçe README](README.tr.md)

![Home page with eight running games around the session clock](docs/en/home.png)

</div>

## Read this first

The [Steam Subscriber Agreement](https://store.steampowered.com/subscriber_agreement/) (section 4) forbids faking gameplay statistics, playtime included, and earning rewards without genuine input. Running games you are not playing falls under that. Valve can restrict or close accounts for it. No tool can promise otherwise, and hiding your status from friends does not hide anything from Valve. **Use it at your own risk.**

SteamHourBoost does not bypass anti-cheat or any other protection, and it never sells, trades or touches your inventory.

## Install

1. Open the [latest release](https://github.com/Tarjoy/SteamHourBoost/releases/latest) and download `SteamHourBoost-<version>-Windows-x64.zip`.
2. Right-click the zip and choose **Extract All**. Do not run the app from inside the zip.
3. Open `SteamHourBoost.exe` in the extracted folder.

There is no installer and nothing else to set up. You need 64-bit Windows 10 or 11.

**Windows shows a blue "Windows protected your PC" window?** The app is not code-signed, so SmartScreen does not know it. Check the download first: run the command below in the folder with the zip and compare the result with the `.sha256` file on the release page. If they match, choose **More info**, then **Run anyway**.

```powershell
Get-FileHash .\SteamHourBoost-*-Windows-x64.zip
```

## First boost

1. **Connect.** Choose **Local Steam** if Steam is open on this PC. No sign-in needed. Choose **Steam Guard QR** to scan a code with the Steam mobile app instead; CardBoost needs this one.
2. **Pick games.** Click up to 32 covers in the library.
3. **Press Start.** The Home page shows what is running and for how long.
4. **Press Stop when you are done.** Steam writes the new playtime a few seconds later, and the app tells you how many minutes were added.

### My game is not green in Steam

That is normal. In its own library list Steam only shows **installed** games in green. Time counts for the others too: a game that was not installed went from 1907 to 1912 minutes in a five-minute test. The Home page reads Steam's own record of running games, so you can check there.

## What is inside

### Library
Every game and app on the account, installed or not. Search by name or AppID.

![Library](docs/en/library.png)

### HourBoost
Up to 32 games in one session, three saved lists, automatic stop, and a log of what happened.

![HourBoost](docs/en/hourboost.png)

### CardBoost
Shows which games still have trading cards to drop, read from your own Steam badge pages, and runs them one by one or together. Steam decides when a card drops.

![CardBoost](docs/en/cards.png)

### Themes and languages
14 themes. Nine languages: Türkçe, English, Deutsch, Français, Español, Português, Русский, 中文, 日本語.

![Settings](docs/en/themes.png)

### Also
- **Play while it runs.** If Steam is open on this PC you can play any other game meanwhile.
- **Stays hidden with you.** If you are invisible in Steam, the boost is hidden from friends too.
- **Keeps the PC awake** while boosting. You can turn that off.

| | Local Steam | Steam Guard QR |
|---|---|---|
| Sign-in | The account already open on this PC | Scan a code with your phone |
| HourBoost, library, lists | Yes | Yes |
| CardBoost | No, Steam only shows drops to a signed-in web session | Yes |
| Steam must be running | Yes | No |

## Privacy

- No server, no telemetry, no advertising. The app talks to Steam only.
- It never asks for your password. The QR login stays in memory unless you choose "Stay signed in on this PC"; then it is encrypted for your Windows account.
- It writes no log files.
- Settings, lists and covers are in `%APPDATA%\SteamHourBoost`. Delete that folder and the app folder to remove everything.

## Build it yourself

Needs Windows and Node.js 22.12 or newer.

```powershell
git clone https://github.com/Tarjoy/SteamHourBoost.git
cd SteamHourBoost
npm ci
npm start
```

| Command | Does |
|---|---|
| `npm test` | Unit tests with stand-in Steam data |
| `npm run test:ui` | Drives the real window against a stand-in Steam, saves screenshots |
| `npm run package` | Builds the Windows x64 zip in `dist` |

`src/main` holds the Steam connections, library and sessions. `src/renderer` is the interface, plain JavaScript without a build step. `src/preload` is the only bridge between them. Releases are built from this source by [GitHub Actions](.github/workflows/build.yml).

## Not verified yet

Local sessions, playtime, library, covers and visibility were checked against a real Steam client. CardBoost's card list, switching Steam to Invisible, and long sessions with 32 games were only tested with stand-in Steam data. If something is off, please [open an issue](https://github.com/Tarjoy/SteamHourBoost/issues).

## Credits

Developed by Tarjoy. [MIT license](LICENSE).

Built with [steam-user](https://github.com/DoctorMcKay/node-steam-user), [steam-session](https://github.com/DoctorMcKay/node-steam-session), [steamworks.js](https://github.com/ceifa/steamworks.js), [koffi](https://koffi.dev), [Electron](https://www.electronjs.org), the Onest typeface and Phosphor icons (see `licenses`).

Not affiliated with Valve. Steam and game artwork belong to their owners.
