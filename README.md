<div align="center">

<img src="src/assets/social-preview.png" alt="Quick Dashboard" width="100%" />

# Quick Dashboard

**A lightweight, glassy desktop launcher for Windows — your apps, websites, and Chrome profiles, one click away.**

[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-7c5cff)](LICENSE)

<img src="src/assets/hero.png" alt="Quick Dashboard on the desktop" width="100%" />

</div>

---

## Overview

Quick Dashboard is a transparent, always-available desktop widget that lives on your desktop. Arrange your programs, websites and Chrome profiles into customizable "boards" of glass tiles, resize and place them freely, and launch anything with a single click. It is built with [Tauri 2](https://tauri.app) (Rust + WebView2), so it stays small and easy on system resources.

The interface is right-to-left and in Arabic.

## Features

- **One-click launching** — programs (`.exe`/`.lnk`), websites, and specific Google Chrome profiles (optionally opening a chosen URL).
- **Free-form boards** — drag, drop, resize and reorder tiles anywhere on a canvas; build as many boards as you like.
- **Liquid-glass design** — translucent frosted tiles with a circular glass clock widget showing the time and date.
- **Desktop-layer mode** — pin the panel beneath every other window so it only shows on the desktop, never in your way.
- **Hover dock** — a compact control bar that stays hidden until you hover, keeping the desktop clean.
- **Auto icons** — automatically extracts program icons and website favicons; or set your own emoji/image.
- **Quick search** — filter every tile as you type.
- **Flexible visibility** — keep it floating on top, or summon/dismiss it with a global hotkey.
- **Tray integration, autostart, and import/export** of your full configuration.
- **Lightweight** — minimal CPU/GPU footprint; the clock pauses all work when the window is hidden.

## Screenshots

<div align="center">

<img src="src/assets/showcase-desktop.png" alt="Quick Dashboard boards and tiles" width="100%" />

</div>

## Download

Grab the latest installer from the [**Releases**](../../releases) page:

- `Quick Dashboard_x.y.z_x64-setup.exe` — NSIS installer (recommended, no admin needed).
- `Quick Dashboard_x.y.z_x64_en-US.msi` — MSI installer.

> The app is unsigned, so Windows SmartScreen may warn you on first run. Click **More info → Run anyway** to continue.

**Requirement:** [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (pre-installed on Windows 11 and most Windows 10 systems).

## Build from source

### Prerequisites

- [Node.js](https://nodejs.org) 18+
- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- Windows build tools (the [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/))

### Run in development

```bash
npm install
npm run tauri dev
```

### Build installers

```bash
npm run tauri build
```

The bundled `.exe` and `.msi` are written to `src-tauri/target/release/bundle/`.

## Tech stack

| Layer | Technology |
|-------|-----------|
| Shell / native | Tauri 2, Rust |
| Frontend | Vanilla HTML, CSS, JavaScript (no framework) |
| Rendering | WebView2 |

## Configuration & data

Your boards, tiles and settings are stored as JSON in the app config directory:

```
%APPDATA%\com.riad.dashboard\state.json
```

You can back it up or move it between machines with the **Export / Import** buttons in Settings.

## Contributing

Issues and pull requests are welcome. For larger changes, please open an issue first to discuss what you'd like to change.

## License

Released under the [MIT License](LICENSE).

---

<div dir="rtl">

## نبذة بالعربية

**Quick Dashboard** هي لوحة تحكم خفيفة وأنيقة لسطح مكتب ويندوز، تتيح لك الوصول السريع إلى برامجك ومواقعك وبروفايلات Chrome بنقرة واحدة. صُمّمت بأسلوب الزجاج السائل (Liquid Glass) وبُنيت بـ Tauri 2 لتكون خفيفة على موارد الجهاز.

**أبرز المزايا:**

- تشغيل البرامج والمواقع وبروفايلات Chrome بنقرة واحدة.
- لوحات حرة: اسحب وأفلِت وغيّر حجم وترتيب البلاطات كما تشاء.
- تصميم زجاجي مع ساعة دائرية تعرض الوقت والتاريخ.
- وضع «طبقة سطح المكتب» لإبقاء اللوحة خلف كل النوافذ.
- شريط تحكم يظهر عند المرور بالماوس فقط للحفاظ على نظافة سطح المكتب.
- استخراج تلقائي لأيقونات البرامج وأيقونات المواقع.
- بحث فوري، اختصار لوحة مفاتيح، تشغيل تلقائي مع ويندوز، وتصدير/استيراد الإعدادات.

**التحميل:** نزّل أحدث نسخة من صفحة [Releases](../../releases) واختر ملف `setup.exe`.

</div>
