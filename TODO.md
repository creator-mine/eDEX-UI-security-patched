# TODO — eDEX-Nova 4.0.0 (отказ от Electron в пользу Tauri 2 / WebView2)

Статус: **реализовано, проверено и опубликовано как v4.0.0** (см. `docs/AUDIT_4.0.0.md`, `docs/RELEASE_NOTES_4.0.0.md`).

## Зафиксированные решения

- Продукт: **eDEX-Nova**, версия **4.0.0**.
- Оболочка: **Tauri 2 + WebView2**, Windows-first. Бэкенд остаётся отдельным Rust-сайдкаром **`edexd`** (протокол, `window.edex`, плагины, темы, EVA, RU-локализация, Alt+Shift не переписаны).
- Имена: `productName: "eDEX-Nova"`, exe `eDEX-Nova.exe`, установщик `dist/eDEX-Nova-Windows-x64.exe`, ярлык `eDEX-Nova.lnk`, Tauri `identifier: "com.creatormine.edex-nova"`, Rust-пакет шелла `edex-nova`.
- Каталог данных: **`%APPDATA%\eDEX-Nova`** с однократной атомарной миграцией из `%APPDATA%\eDEX-UI` (старый каталог не изменяется и не удаляется).
- Репозиторий и `update.check` не переименовываются: `creator-mine/eDEX-UI-security-patched`.
- `LICENSE` (GPLv3), копирайты и атрибуция оригиналу eDEX-UI сохранены.
- Electron 3.0 остаётся отдельным приложением (`eDEX-UI`, свой ярлык, своя папка установки, свой `%APPDATA%\eDEX-UI`) и может временно стоять рядом.

## Фаза 0 — прототип и контракт

- [x] Зафиксировать таблицу `window.edexShell` и список синхронных вызовов, требующих async в Tauri. **Итог:** `docs/TAURI_SHELL_CONTRACT.md`; async нужны только `win.isFullScreen/isMaximized/getSize/getBounds`, `screen.getAllDisplays`, `clipboard.readText`; `assets.*`, `fonts.*`, `lastWindowState.load`, `path.*` остаются синхронными.
- [x] Прототип Tauri-окна: WebView2 + xterm WebGL/лигатуры, шрифты из `%APPDATA%`, аудио, plugin `<script>`/`<link>`, CSP. **Итог:** `docs/PHASE0_REPORT.md`; 15/15 проверок на release и установленной сборке, 0 нарушений CSP. Найдено: `withGlobalTauri` только внутри `app`; Tauri добавляет nonce/hash в `style-src`/`script-src` и ломает `<style>` xterm и inline-обработчики.
- [x] Asset protocol (`convertFileSrc`, scope) и запасной `edex://` (CORS + whitelist); WebView2 remote debugging + CDP. **Итог:** оба протокола работают; asset — 403 вне scope, `edex://` — 403 outside/traversal, 404 missing; CDP проверен. Прототипные файлы после Фазы 3 удалены, отчёт сохранён.
- [x] Tauri-сборка даёт `eDEX-Nova.exe` и ярлык `eDEX-Nova.lnk`. **Итог:** `[[bin]] eDEX-Nova` + `mainBinaryName: "eDEX-Nova"`; NSIS ставит в `%LOCALAPPDATA%\eDEX-Nova`, создаёт `Desktop\eDEX-Nova.lnk` и ярлык в Start Menu; удаление чистое.

## Фаза 1 — Rust-шелл `src-tauri/`

- [x] Crate `edex-nova`: `main.rs`, `daemon.rs`, `placement.rs`, `window_state.rs`, `commands.rs`, `shortcuts.rs`, `open.rs`, `data_migration.rs`, `protocol.rs` (запасной `edex://`), `capabilities/default.json`.
- [x] `daemon.rs`: запуск `edexd.exe` (packaged — `resources\edexd\edexd.exe`, dev — `backend/target/release/edexd.exe`), аргументы `--port 0 --token --data-dir --assets-dir --examples-dir --version --parent-pid`, handshake из stdout, одноразовый `config.bootstrap` по WS (`tungstenite`), watchdog (выход `edexd` → выход приложения, при выходе приложения — kill `edexd`).
- [x] Скрытое окно (`WebviewWindowBuilder`, `decorations/resizable` по `allowWindowed`, `title: "eDEX-Nova"`, `background_color`, `zoom_hotkeys_enabled(false)`, `initialization_script` с `window.__EDEX_SHELL__`), физические bounds/fullscreen/maximize, затем `show()`.
- [x] `window.__EDEX_SHELL__`: `wsUrl`, `version`, `argv`, `platform`, `versions`, `paths`, `settings`, `shortcuts`, `themes`, `keyboards`, `fonts`, `overrides`, `username`, `uptimeSec`, `assetsPath`, `assetsData` (i18n `ru/en` + `boot_log.txt`), `lastWindowState`; `runtimeLabel` (`WebView2 <ver>`) вычисляется адаптером.
- [x] `data_migration.rs`: allowlist-копирование `%APPDATA%\eDEX-UI` → temp `%APPDATA%\eDEX-Nova.migrating-<pid>` → маркер `.migrated.json` → атомарный `rename`; fallback на старый каталог; повтор при неполном целевом каталоге; symlink/junction не обходятся; абсолютные пути в `settings.json` (`cwd`) переписываются на новый каталог; старый каталог не трогается. 5 unit-тестов + реальная миграция.
- [x] JS-адаптер `src/shell/adapter-tauri.js` (тот же `window.edexShell`, `__TAURI__.core.invoke/convertFileSrc`, `event.listen`) + `src/shell/path-win32.js` (join/resolve/basename/dirname/extname/normalize/isAbsolute/sep; 4 922/4 922 сравнений с Node `path.win32`).
- [x] `ui.html`: подключены `shell/path-win32.js`, `shell/adapter-tauri.js`, скомпилированные JSON-глобалы до `backend/client.js`; `client.js` не переписывался; CSP-мета удалена (CSP задаётся Tauri).

## Фаза 2 — паритет оболочки

- [x] `placement.rs` + `window_state.rs`: выбор монитора (displayId → displayBounds → settings.monitor → nearest → primary), пересечение bounds, restore после fullscreen (bounds или 960×540 + guard против отложенного восстановления Tauri/Windows), физические пиксели, `set_outer_size` (компенсация non-client frame), дебаунс `lastWindowState.json` 350 мс и запись при закрытии. Проверено на 3 мониторах (все scale 1.0; mixed-DPI на железе не проверялся).
- [x] События окна `edex:win-event`: `{type, size, bounds, isFullScreen, isMaximized, displayId}` для `resize/maximize/unmaximize/enter-full-screen/leave-full-screen/focus/blur`; проверены resize/leave/enter/focus и обработчик `keepGeometry` (`1200×500` → `1200×675`).
- [x] Команды `shell_*`: `isFullScreen`, `setFullScreen`, `isMaximized`, `unmaximize`, `minimize`, `getSize`, `setSize`, `getBounds`, `setBounds`, `focus`, `quit`, `relaunch`, `toggleDevTools`, `clipboardReadText/WriteText`, `pickFolder` (rfd), `openPath`, `openExternal` (только http/https), `getDisplays`, `lastWindowStateSave`, `shortcutsRegister/UnregisterAll`. `setVisualZoomLevelLimits` — sync no-op (zoom отключён в окне); `lastWindowState.load` — sync из bootstrap-кэша.
- [x] Глобальные хоткеи (`tauri-plugin-global-shortcut`): регистрация списка, `TAB_X` → `TAB_1..9`, событие `edex:shortcut-trigger`, `unregisterAll`. Регистрация возвращает `true`, ошибок в логе нет; физическое нажатие хоткея автотестом не эмулировалось.
- [x] Single-instance (`tauri-plugin-single-instance`) с фокусом существующего окна. **Проверено:** второй процесс завершается с кодом 0, остаётся одно окно/один `edexd`.
- [x] Правки рендера: `toggleFullScreen` async; обработчик `win.on("resize")` на payload; `clipboard.paste` async; `await screen.getAllDisplays()`; `runtimeLabel` вместо Electron; `copy` с fallback на shell clipboard; `WebglAddon`/`LigaturesAddon` в try/catch с откатом на DOM-рендерер.
- [x] Ассеты: бандловые — относительные URL; i18n и `boot_log.txt` — в `__EDEX_SHELL__.assetsData`; `file-icons.json` и `grid.json` компилируются в JS-глобалы (`__EDEX_FILE_ICONS__`, `__EDEX_GRID__`); `assets.readJSON/readText` синхронные; `fonts.url` и плагины — через asset protocol; scope в Rust только на `%APPDATA%\eDEX-Nova\{fonts,plugins}`; запасной `edex://` зарегистрирован.
- [x] CSP в `tauri.conf.json`: `'self'`, `'unsafe-inline'`, `http://asset.localhost`, `http://edex.localhost`, `connect-src ipc: http://ipc.localhost ws://127.0.0.1:*`; `app.withGlobalTauri: true`; `dangerousDisableAssetCspModification: ["style-src","script-src"]` (иначе nonce/hash Tauri блокируют динамические `<style>` xterm и inline `onclick`). 0 нарушений CSP в тестах.

## Фаза 3 — фронтенд, сборка, CI, удаление Electron

- [x] `scripts/prebuild-web.js`: staging `prebuild-web/` без `_boot.js`, `preload.js`, `services/`, `node_modules`; минификация (`prebuild-minify.js`), runtime-библиотеки под `vendor-runtime/` (Tauri не принимает `node_modules` в frontendDist), `vendor.bundle.js`, компиляция крупных JSON в JS-глобалы, `index.html` = копия `ui.html`. PDF.js 4.2.67 (ESM) + генерируемый `pdfjs-loader.mjs`.
- [x] `src-tauri/tauri.conf.json`: `productName: "eDEX-Nova"`, `identifier: "com.creatormine.edex-nova"`, `frontendDist: "../prebuild-web"`, `withGlobalTauri: true`, `beforeBuildCommand: "node scripts/prebuild-web.js"`, `bundle.targets: ["nsis"]`, `resources`: `edexd/edexd.exe`, `assets/{themes,kb_layouts,fonts,i18n,misc/boot_log.txt}`, `plugins/examples`; `webviewInstallMode: embedBootstrapper`, `installMode: "currentUser"`; артефакт → `dist/eDEX-Nova-Windows-x64.exe` через `scripts/collect-artifact.js`.
- [x] Electron удалён: `src/_boot.js`, `src/preload.js`, `src/services/`; `package.json` (root) — только build-тулинг (`@tauri-apps/cli`, `clean-css`, `node-json-minify`, `terser`, `ws`), `src/package.json` — только runtime-библиотеки + devDependencies для vendor bundle; lock-файлы обновлены; скрипты `shell:dev`/`shell:build`/`package:windows`.
- [x] CI `.github/workflows/build-binaries.yaml`: Node 20, Rust stable, `npm ci`, `npm ci --prefix src --omit=optional`, `npm run package:windows`, загрузка `dist/eDEX-Nova-Windows-x64.exe`. На GitHub Actions не запускался (локальная сборка и тесты пройдены).

## Фаза 4 — тесты и регрессия

- [x] Автотесты на WebView2 через CDP: `tests/functional.js` — **32/32**, `tests/eva.js` — **28/28** на финальной установленной сборке; `tests/run-tests.js` сам запускает exe с remote debugging. Проверки, завязанные на `file:///`/`app.asar`, отсутствовали/не требовались.
- [x] Тесты миграции данных: 5 Rust unit-тестов (allowlist, повтор, чистый профиль, неполный target, ошибка→fallback); реальная миграция финальным установщиком — всё перенесено в `%APPDATA%\eDEX-Nova`, `settings.cwd` переписан, `%APPDATA%\eDEX-UI\settings.json` SHA256 не изменился, повторный запуск не мигрирует, DPAPI-секреты работают (secrets.json без plaintext), кэши/`geoIPcache`/`Preferences` не скопированы.
- [ ] Ручная матрица (частично): **проверено** — 3 монитора (scale 1.0), fullscreen↔windowed `1200×700` и windowed-старт без дрейфа, `keepGeometry`, клипборд, регистрация хоткеев, установка `hello-world` из bundled-ресурсов, AI-плагин, шрифты (tron/EVA/Geist), сохранение/перезагрузка/удаление тем, EVA HUD и редактор, Alt+Shift и RU-клавиатура, терминал (ввод, вкладки, Reload UI), single-instance, PDF.js 4 worker, запуск рядом с Electron 3.0. **Не проверено на железе:** mixed-DPI, физическое нажатие глобального хоткея, интерактивный диалог выбора папки, `openPath` на реальном файле (валидация проверена), devtools по Ctrl+Shift+I, медиаплеер/fuzzy finder, opt-in глобус (`live`/`beauty`).
- [x] Замеры против 3.0.0: установщик 11,46 МБ (10,93 MiB) против 99,96 МБ; installed 20,45 МБ против 343,9 МБ; CPU 10,0 % одного ядра / 1,25 % системы против 19,8 % / 2,5 %; `edexd` 24,6 МБ WS; app core 9 процессов (WebView2 helpers), WS 483,8 МБ (полное дерево 613,3 МБ). Детали — `docs/PERFORMANCE.md`.

## Фаза 5 — брендинг eDEX-Nova, документация, релиз 4.0.0

- [x] Пользовательские тексты «eDEX-UI» → «eDEX-Nova»: окно/`<title>`, `boot.welcomeTo` и `update.message` в `ru.json`, `fs.*` подписи, `_renderer.js` (Kernel, титульный экран, приветствие), `boot_log.txt`, `filesystem.class.js`, `updateChecker.class.js`, примеры плагинов; атрибуция оригиналу сохранена (README, LICENSE, docs).
- [x] Документация: `README.md`, `docs/ARCHITECTURE.md`, `docs/PERFORMANCE.md`, `docs/RELEASE.md`, `docs/PLUGINS.md`, `docs/AI_PLUGIN.md`, `docs/EVANGELION_MODE.md`, `docs/SHORTCUTS.md`, `SECURITY.md`, `CHANGELOG.md` (4.0.0), `docs/RELEASE_NOTES_4.0.0.md`, `docs/AUDIT_4.0.0.md`, `media/screenshot_v4.png`.
- [x] Версии `4.0.0`: `package.json`, `src/package.json`, lock-файлы, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `backend` crates (`edexd`, `edex-protocol`), `edexd --version 4.0.0`.
- [x] Сборка установщика: `dist/eDEX-Nova-Windows-x64.exe`, 11 459 123 байт, SHA256 `3610F2EDC8F0EF0DDDA5D6B07982DC0360B3F667A67E8783A4B926A160BC48B6`; установлен в `%LOCALAPPDATA%\eDEX-Nova`, ярлык `eDEX-Nova.lnk`; миграция с реального `%APPDATA%\eDEX-UI` проверена; данные/темы/плагины/секреты на месте; приложение оставлено запущенным с ярлыка (fullscreen 1920×1080). Electron 3.0 ещё не удалён — удалить вручную после проверки.
- [x] Коммиты в `develop` и `master` (`1005d8b`), `gh release create v4.0.0 ... --target master` — опубликовано: https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v4.0.0 ; digest ассета `sha256:3610f2edc8f0ef0ddda5d6b07982dc0360b3f667a67e8783a4b926a160bc48b6` совпадает с локальным SHA256, размер 11 459 123 байт.

## Фаза 6 — обязательный аудит кода

- [x] Rust-шелл `src-tauri/` отревьюирован; `cargo fmt --check`, `cargo clippy -- -D warnings`, 13 unit-тестов; обработка ошибок spawn/handshake/RPC/asset-scope, остановка `edexd` на ошибках старта, watchdog; паника при закрытии/выходе не выявлена.
- [x] Безопасность: валидация `shell_*` (размеры/координаты/контекст), `openExternal` только http/https (unit + живая проверка), scope asset protocol только `fonts`/`plugins`, `edex://` canonicalize + whitelist, токен не логируется, миграция не следует по symlink, UTF-8-безопасное переписывание путей, секреты только DPAPI-шифртекст.
- [x] JS-адаптер и правки рендера отревьюированы; `path-win32.js` — 4 922/4 922 против Node; подписки `win.on`/`onTrigger` снимаются (`off`), Reload UI проходит (EVA suite), `window.edex`/`window.edexShell` сохранили методы.
- [x] Чистка после Electron: `grep` оставляет только исторические комментарии/документацию/исключения staging; мёртвые Electron-зависимости и скрипты удалены, lock-файлы и CI обновлены.
- [x] Качество и зависимости: fmt/clippy для `src-tauri` и `backend` (backend: 9 pre-existing замечаний исправлено), `cargo test`, `npm audit` root — 0, `src` prod `--omit=optional` — 0; `pdfjs-dist` обновлён 3.11.174 → 4.2.67 (High GHSA-wgrm-67xf-hhpq), `terser` 5.44 → 5.51.4 (moderate); `node --check` изменённых JS; `edexd` 4,67 МБ.
- [x] Брендинг/документация: пользовательские «eDEX-UI» заменены, остались атрибуция/история; пути `%APPDATA%\eDEX-Nova` согласованы; версии 4.0.0 согласованы; LICENSE/атрибуция на месте.
- [x] Повторный прогон тестов после ревью на финальной установленной сборке: functional 32/32, EVA 28/28, миграция, single-instance, keepGeometry, PDF.js, перф-замеры.
- [x] Отчёт по аудиту: `docs/AUDIT_4.0.0.md` (critical/high открытых нет; 2 High/Medium исправлены в коде: PDF.js advisory, CSP; остальные Medium/Low закрыты).

## Фаза 7 — полировка

- [x] Критичные/средние замечания аудита исправлены и проверены (см. `docs/AUDIT_4.0.0.md`).
- [x] Стиль: `cargo fmt` для `src-tauri` и `backend`, единые имена команд `shell_*`, событий `edex:*`, комментарии по DPI, asset protocol, миграции и CSP.
- [x] Понятные ошибки: при отказе старта (нет `edexd`, таймаут handshake и т.п.) показывается нативное окно ошибки `rfd::MessageDialog` + запись в stderr; миграция при сбое пишет предупреждение и работает на старом каталоге; ошибки плагинов/команд логируются в консоль/`edex.log`; WebGL-фолбэк с предупреждением.
- [x] Краевые сценарии: повторный запуск (single-instance), неполный target (unit-тест + удаление при реальном тесте), сбой миграции (unit-тест fallback), пустой/битый `settings.json` (edexd sanitize + миграция не падает — unit-тест/код), отсутствующий `%APPDATA%\eDEX-Nova` (fresh профиль), закрытие во время старта (watchdog/Exit), свёрнутое окно (`unminimize` в single-instance/focus).
- [x] Документация и release notes обновлены по итогам аудита; установщик пересобран после последних изменений кода, SHA256 зафиксирован, тесты повторены.
- [x] Финальная проверка: чистая установка + миграция с реального профиля, запуск с ярлыка, полный прогон автотестов и замеров на установленной сборке, итоговый SHA256 зафиксирован. Приложение запущено с ярлыка.

## Риски и меры

- [x] Asset protocol/CSP для плагинных скриптов, шрифтов и аудио → проверено; fallback `edex://` зарегистрирован и покрыт unit-тестом (canonicalize/403/404).
- [x] Синхронные API (`win.*`, clipboard, `getAllDisplays`, `assets`) → список из Фазы 0, Promise-адаптер + точечные правки рендера, `assets` через JS-глобалы и bootstrap-карту.
- [x] DPI/мультимонитор → работа в physical px, позиционирование скрытого окна, 3 монитора; mixed-DPI остаётся непроверенным на железе (все scale 1.0).
- [x] WebGL/лигатуры xterm в WebView2 → проверено, try/catch с откатом на DOM-рендерер.
- [x] Отсутствие WebView2 на старых Win10 → `webviewInstallMode: embedBootstrapper` в NSIS.
- [x] Тесты без Electron CDP → WebView2 remote debugging, `tests/run-tests.js`.
- [x] Потеря данных при миграции → allowlist, temp + атомарный rename, маркер, fallback, старый каталог не изменяется; проверено unit-тестами и реальным запуском.
- [x] Конфликт с Electron 3.0 → разные exe/ярлык/папка установки/каталог данных; 3.0 не тронут.
- [ ] Остаточные риски (не блокируют 4.0.0): `'unsafe-inline'` в CSP из-за legacy inline `onclick`/динамических `<style>` xterm; неподписанный установщик (SmartScreen); плагины — доверенный код без песочницы; mixed-DPI не проверен физически; CI-workflow обновлён, но на GitHub Actions не запускался.
