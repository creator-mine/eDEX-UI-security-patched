# TODO — eDEX-Nova 4.2.0

Статус: v4.2.0 опубликован 17.12.2026 — https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v4.2.0 (установщик `eDEX-Nova-Windows-x64.exe`, 11 530 717 байт, SHA256 `1F7267AB5920CE966B65FA688C32CEB74E7B01A258390804D2DB2E434F76AF61`). Выполненные пункты Phase 0–8 и релизов 4.0.0–4.2.0 из TODO удалены; история и проверки — в `docs/RELEASE_NOTES_4.2.0.md`, `docs/RELEASE_NOTES_4.1.1.md`, `docs/RELEASE_NOTES_4.1.0.md`, `docs/AUDIT_4.0.0.md`, `CHANGELOG.md`.

## Зафиксированные решения

- Продукт: **eDEX-Nova**, версия **4.2.0**.
- Оболочка: **Tauri 2 + WebView2**, Windows-first. Бэкенд остаётся отдельным Rust-сайдкаром **`edexd`** (протокол, `window.edex`, плагины, темы, EVA, RU-локализация, Alt+Shift не переписаны).
- Имена: `productName: "eDEX-Nova"`, exe `eDEX-Nova.exe`, установщик `dist/eDEX-Nova-Windows-x64.exe`, ярлык `eDEX-Nova.lnk`, Tauri `identifier: "com.creatormine.edex-nova"`, Rust-пакет шелла `edex-nova`.
- Каталог данных: **`%APPDATA%\eDEX-Nova`** с однократной атомарной миграцией из `%APPDATA%\eDEX-UI` (старый каталог не изменяется и не удаляется).
- Репозиторий и `update.check` не переименовываются: `creator-mine/eDEX-UI-security-patched`.
- `LICENSE` (GPLv3), копирайты и атрибуция оригиналу eDEX-UI сохранены.
- Electron 3.0 остаётся отдельным приложением (`eDEX-UI`, свой ярлык, своя папка установки, свой `%APPDATA%\eDEX-UI`) и может временно стоять рядом.

## Безопасность (остаточные пункты Phase 8)

- [ ] **SEC-02 (остаток): `style-src`.** В `src-tauri/tauri.conf.json` `script-src` уже без `'unsafe-inline'` и `dangerousDisableAssetCspModification` удалён, но `style-src 'unsafe-inline'` остаётся из-за inline style-атрибутов и динамического `<style>` xterm. **Исправить:** перейти на nonce/хэши или вынести стили (включая xterm) и убрать `'unsafe-inline'` из `style-src`; проверить терминал, темы/EVA, модальные окна, sandbox-плагины; прогнать functional (34) и EVA (19), Chromium-наборы, добавить CSP-XSS тест.
- [ ] **SEC-04: Authenticode-подпись.** Установщик и exe не подписаны; в репозитории уже есть SHA-256 checksum и шаг `actions/attest-build-provenance` в build workflow, но для локального релиза 4.2.0 подпись/аттестация отсутствуют. **Исправить:** настроить подпись кода (сертификат/HSM + CI-секрет) для установщика и `eDEX-Nova.exe`/`edexd.exe`, проверять подпись на релизе, публиковать checksums/attestation для CI-сборок, обновить release notes/README/SECURITY.
- [ ] **GitHub Actions.** Workflow `build-binaries.yaml` и `security-audit.yml` обновлены и прибиты к SHA, но не запускались на GitHub Actions. **Проверить:** запустить оба workflow, убедиться в прохождении `npm audit`/`cargo audit`, сборки, checksum и provenance-аттестации; после появления фиксов SEC-02/SEC-04 или изменений кода пересобрать установщик и обновить SHA256/документацию.

## Проверка на реальном железе

- [ ] **Ручная матрица (частично):** проверено — 3 монитора (scale 1.0), fullscreen↔windowed `1200×700` и windowed-старт без дрейфа, `keepGeometry`, клипборд, регистрация хоткеев, установка `hello-world` из bundled-ресурсов, AI-плагин, шрифты (tron/EVA/Geist), сохранение/перезагрузка/удаление тем, EVA HUD и редактор, Alt+Shift и RU-клавиатура, терминал (ввод, вкладки, Reload UI), single-instance, PDF.js 4 worker, запуск рядом с Electron 3.0. **Не проверено на железе:** mixed-DPI, физическое нажатие глобального хоткея, интерактивный диалог выбора папки, `openPath` на реальном файле (валидация проверена unit-тестами), devtools по Ctrl+Shift+I (в release должен быть no-op), медиаплеер/fuzzy finder, opt-in глобус (`live`/`beauty`).

## Остаточные ограничения (низкий приоритет)

- [ ] **Потеря уведомлений при перегрузке.** RPC/telemetry/net-уведомления используют `try_send` (bounded queue) и могут теряться при переполнении; при требовании строгой доставки — отдельная политика очередей/приоритетов (не блокирует релиз).
- [ ] **TCP ping.** `netstat` продолжает TCP-пробу до `pingAddr` (настраиваемый `1.1.1.1` по умолчанию); внешний IP и проверка обновлений уже opt-in; при расширении privacy-требований добавить отдельный opt-out для ping.
