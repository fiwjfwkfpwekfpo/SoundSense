<div align="center">

<img src="assets/branding/SoundSense.png" alt="SoundSense" width="128" />

# SoundSense

**Личный музыкальный плеер для Android, Windows и Linux.**<br>
SoundCloud, YouTube Music, Яндекс Музыка и локальные файлы в одной библиотеке.

[![Android](https://img.shields.io/badge/Android-3DDC84?style=flat&logo=android&logoColor=white)](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)
[![Linux](https://img.shields.io/badge/Linux-AppImage-FCC624?style=flat&logo=linux&logoColor=black)](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D4?style=flat&logo=windows&logoColor=white)](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)
![Svelte](https://img.shields.io/badge/Svelte_5-FF3E00?style=flat&logo=svelte&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![Telemetry](https://img.shields.io/badge/телеметрия-нет-8b5cf6?style=flat)

🇷🇺 Русский · [🇬🇧 English](README.en.md)

[Скачать](#установка) · [Плагины](#плагины) · [Разработка](#разработка) · [Документация](docs/)

</div>

<p align="center">
  <img src="docs/screens/desktop/player.png" alt="Полноэкранный плеер на ПК" width="860" />
</p>

## Возможности

- **Одна библиотека для всех источников.** Лайки, плейлисты и история общие. Если трек пропал в одном сервисе, плеер найдёт его в другом.
- **Поиск треков, исполнителей и плейлистов** сразу по всем сервисам или в одном выбранном.
- **Импорт по ссылке** из SoundCloud, YouTube Music, Яндекс Музыки, Spotify, Apple Music и Deezer; большие списки грузятся пачками. Повторный импорт добавляет только новое.
- **Плавные переходы** между треками (0–12 с), выравнивание громкости, продолжение с того же места.
- **Звук:** скорость и тон, пресеты Slowed + Reverb и Nightcore, реверб, 10-полосный эквалайзер.
- **Волна вместо прогресс-бара.** Считается на устройстве потоково, перемотка касанием.
- **Тексты песен** с подсветкой строк и слов в такт, свой текст и `.lrc`.
- **Офлайн:** скачивание треков, плейлистов и лайков, отдельный кэш прослушанного.
- **Синхронизация ПК и телефона** напрямую между устройствами, без своего сервера; данные шифруются.
- **Оформление из трёх независимых частей:** стиль, цвета (в том числе по обложке) и анимации.
- **Плагины** с понятными разрешениями и каталогом прямо в приложении.
- **Без телеметрии и рекламы.** Токены хранятся в защищённом хранилище системы.

## Скриншоты

### ПК

<table>
  <tr>
    <td><img src="docs/screens/desktop/home.png" alt="Главная" /></td>
    <td><img src="docs/screens/desktop/library.png" alt="Библиотека" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/search.png" alt="Поиск" /></td>
    <td><img src="docs/screens/desktop/liked.png" alt="Мне нравится" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/sound.png" alt="Звук и эквалайзер" /></td>
    <td><img src="docs/screens/desktop/queue.png" alt="Очередь" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/settings.png" alt="Настройки" /></td>
    <td><img src="docs/screens/desktop/appearance.png" alt="Цвета" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/plugins.png" alt="Каталог плагинов" /></td>
    <td><img src="docs/screens/desktop/player.png" alt="Плеер с текстами" /></td>
  </tr>
</table>

### Android

<p align="center">
  <img src="docs/screens/mobile/m1.jpg" alt="Android 1" width="18%" />
  <img src="docs/screens/mobile/m2.jpg" alt="Android 2" width="18%" />
  <img src="docs/screens/mobile/m3.jpg" alt="Android 3" width="18%" />
  <img src="docs/screens/mobile/m4.jpg" alt="Android 4" width="18%" />
  <img src="docs/screens/mobile/m5.jpg" alt="Android 5" width="18%" />
</p>

## Установка

**[⬇ Скачать последнюю версию](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)** — в описании выпуска есть ссылки на Android, Windows и Linux. Для получения предрелизов включите соответствующую настройку в приложении.

| Платформа | Файл | |
|---|---|---|
| **Android** | `SoundSense-<версия>.apk` | обновляется само |
| **Linux** | `SoundSense-<версия>-x86_64.AppImage` | обновляется само |
| **Windows** | `…-windows-x64-setup.exe` | установщик, обновляется сам |
| | `…-windows-x64-portable.exe` | без установки |

Первый раз APK ставится вручную. Android попросит разрешить установку из этого источника.

### Linux

Скачай AppImage из [Releases](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest) или собери сам: `npm run desktop:appimage` (файл появится в `artifacts/desktop/`). Положи AppImage куда удобно (например, `~/Applications`), сделай исполняемым и запусти. При первом запуске приложение само добавит себя в меню: `~/.local/share/applications/soundsense.desktop` и иконки в `~/.local/share/icons/hicolor/`. Если переместить файл, запись обновится при следующем запуске. Если AppImage уже ведёт AppImageLauncher или похожая программа, приложение ничего не трогает. Убрать запись: `./SoundSense.AppImage --remove-integration`; отключить автоматическую: `SS_NO_INTEGRATION=1`.

Файлы раскладываются по XDG: настройки в `~/.config/soundsense/`, данные в `~/.local/share/soundsense/`, кэш в `~/.cache/soundsense/`.

### Windows

Windows 10 и 11, x64. Есть два варианта, внутри одно и то же приложение:

- **setup.exe** — обычная установка: ярлык в «Пуске», удаление через «Приложения».
- **portable.exe** — без установки, просто запусти.

Всё нужное уже внутри, ничего доставлять не надо. Файлы пока не подписаны, поэтому при первом запуске Windows SmartScreen может предупредить: **Подробнее → Выполнить в любом случае**.

Настройки лежат в `%APPDATA%\SoundSense\`, данные и кэш — в `%LOCALAPPDATA%\SoundSense\`. Портативная и установленная версии используют одни и те же папки. Токены аккаунтов шифруются средствами Windows (DPAPI).

### Обновления

Приложение смотрит на ветку `releases`. Если там версия новее установленной, оно предложит скачать её. Списки изменений прошлых версий есть на экране обновлений. Перед установкой проверяются подпись Ed25519, SHA-256, размер, идентификатор и сертификат пакета; откатиться на старую версию приложение не даст. Проверка идёт сама, при запуске и по таймеру. На Windows сама обновляется установленная версия (тихо ставит новый установщик и перезапускается); portable-версию скачивай из [Releases](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest).

## Плагины

Плагин работает в изолированном Worker и видит только то, что разрешил пользователь. Каталог проверенных плагинов находится в [`plugins/`](plugins/), установка в приложении: **Плагины → Каталог плагинов → Скачать**.

| Плагин | Что делает |
|---|---|
| **Now Playing в Discord** | сообщение с текущим треком в канал Discord через вебхук |
| **Скробблер ListenBrainz** | записывает прослушивания в ListenBrainz |
| **Таймер сна** | пауза через 15–60 минут или после трека |
| **Счётчик прослушиваний** | топ треков, пример использования API |
| **lyrics.ovh** | дополнительный источник текстов |

Свой плагин: папка в `plugins/src/` с `manifest.json` (имя и описание обязательны), `main.js` и иконкой, затем `npm run plugin:catalog`. API и разрешения описаны в [docs/PLUGINS.md](docs/PLUGINS.md).

## Разработка

Нужен Node.js 20.18+ и npm.

```sh
npm ci
npm run dev            # http://127.0.0.1:5173, добавьте /?demo=1 для демо-библиотеки
npm run check          # типы Svelte и TypeScript
npm run lint           # цвета только из пакетов оформления, границы слоёв
npm test               # unit-тесты
npm run test:ui        # браузерные тесты (Playwright)
```

```sh
npm run desktop                 # Electron в режиме разработки
npm run desktop:appimage        # AppImage в artifacts/desktop/
npm run desktop:win             # Windows x64: установщик и portable (сборка — в docs/RELEASES.md)
npm run android:setup           # один раз: SDK и JDK в .toolchain/
npm run android:apk             # APK в artifacts/android/
npm run plugin:catalog          # пересобрать каталог плагинов
```

Выпуск версии (проверки, APK, подпись, публикация в ветку `releases`): `npm run release` или `npm run release -- --prerelease`, подробности в [docs/RELEASES.md](docs/RELEASES.md).

### Структура

```text
src/core/        ядро: источники, библиотека, очередь, синхронизация, обновления, плагины
src/platform/    адаптеры браузера, Android и Electron
src/ui/          интерфейс на Svelte (общий для ПК и телефона)
android/         Capacitor и нативные части на Java
desktop/         оболочка Electron
config/          настройки сборки и тестов
plugins/         каталог плагинов: src/, packages/, catalog.json
scripts/         сборка, проверки, выпуск
tests/           unit, UI, сборка, производительность
tools/           Telegram-бот канала и форума
docs/            ТЗ, оформление, плагины, выпуски, изменения
```

## Сообщество

- Канал: [@OpenSoundSense](https://t.me/OpenSoundSense)
- Форум: [@SoundSenseForum](https://t.me/SoundSenseForum)

## Документация

- [ТЗ и принципы](docs/SPEC.md)
- [Оформление: стиль, цвета, анимации](docs/APPEARANCE.md)
- [Общие компоненты интерфейса](docs/UI.md)
- [Плагины и каталог](docs/PLUGINS.md)
- [Сборка и выпуск](docs/RELEASES.md) · [Обновления и списки изменений](docs/updates-and-releases.md)
- [Изменения Android](docs/CHANGELOG.android.md) · [Изменения ПК](docs/CHANGELOG.desktop.md)
- [О репозитории](docs/REPOSITORY.md)
- [Telegram-бот канала и форума](tools/telegram/README.md)
