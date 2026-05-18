# PWA Feature Lab

Eine vollständige Demo-PWA nur mit HTML, CSS und Vanilla JavaScript – ohne Frameworks und ohne Build-Step. Die App dient als „Feature Lab“, um moderne und ältere PWA-/Web-App-Capabilities live in einem Browser oder auf dem Homescreen zu testen.

Die Demo-Oberfläche und Erklärtexte sind bewusst auf Deutsch gehalten.

## Enthaltene Dateien

- `index.html` – App-Shell, Dashboard, Feature-Karten und UI-Steuerung
- `styles.css` – responsives smartphone-first Styling
- `app.js` – Feature-Detection, Tests, lokale Demo-Daten, Install-Flow und Service-Worker-Status
- `sw.js` – versionierter Service Worker mit App-Shell-Caching, Runtime-Caching und Offline-Fallback
- `manifest.webmanifest` – Manifest mit Icons, Screenshots, Shortcuts, Share/File/Protocol/Launch Handlern
- `offline.html` – Offline-Fallback-Seite
- `demo-data.json` – lokale Laufzeit-Demo-Daten für Runtime-Caching
- `assets/icons/*` und `assets/screenshots/*` – generierte Icons und Manifest-Screenshots

## Starten

Die App ist eine statische Website und braucht keinen Build-Step.

### Lokal testen

Service Worker funktionieren **nicht** über `file://`. Nutze einen lokalen Server, z. B.:

```bash
cd /home/runner/work/PWA/PWA
python3 -m http.server 4173
```

Danach im Browser öffnen:

- `http://localhost:4173/` für lokale Entwicklung (localhost gilt als sicherer Kontext für viele APIs)
- oder per HTTPS hosten, wenn du auf einem Smartphone im selben Netz testest

Alternativ kannst du auch einfache Static-Server wie `npx serve` verwenden, wenn Node.js vorhanden ist.

## Wichtige Hinweise zu HTTPS und PWA-Verhalten

- Viele Features brauchen **HTTPS** oder `localhost`, z. B. Service Worker, Notifications, Clipboard, Geolocation, Kamera/Mikrofon, Web Share, File System Access.
- Über `file://` funktionieren Service Worker und Installierbarkeit nicht.
- Der Install-Button basiert auf `beforeinstallprompt`. Das Event ist nicht in allen Browsern verfügbar.
- Auf iOS Safari erfolgt die Installation typischerweise über **Teilen → Zum Home-Bildschirm** statt über einen programmatischen Install-Dialog.

## Auf dem Homescreen installieren

### Android / Chrome

1. App über HTTPS oder `localhost` öffnen.
2. Warten, bis Manifest und Service Worker geladen sind.
3. Install-Button verwenden oder die Browser-Aktion **Installieren / Zum Startbildschirm hinzufügen** wählen.
4. Nach Installation startet die App im Standalone-Modus.

### iOS / Safari

1. App über HTTPS öffnen.
2. Über das Safari-Teilen-Menü **Zum Home-Bildschirm** wählen.
3. iOS zeigt meist **kein** `beforeinstallprompt`; die UI weist darauf hin.
4. Nach dem Hinzufügen kann die App im Standalone-Modus gestartet werden.

### Desktop Chrome / Edge

- Browser zeigen oft ein Install-Symbol in der Adressleiste, wenn Manifest + Service Worker + HTTPS passen.
- Manche APIs sind auf Desktop vorhanden, andere nur mobil oder nur in installierten PWAs sichtbar (z. B. Badging, Shortcuts, File Handling).

## Was die Demo zeigt

- Installierbarkeit, Standalone-Modus, Secure Context, Online/Offline-Status
- Service Worker Status, Cache-Version, Update-Erkennung, `skipWaiting`, `clients.claim`
- App-Shell-Caching, Runtime-Caching und Offline-Fallback
- lokale Demo-Daten per `localStorage`
- simulierte Request-Queue, die bei Online-Rückkehr abgearbeitet wird
- Feature-Karten mit Capability-Erkennung, Status, Test-Button und Ergebnis-Log

## Getestete Capabilities im Feature-Lab

- Service Worker / Cache API / Web App Manifest / Install Prompt
- Notifications / Push / Background Sync / Periodic Background Sync / Badging
- Web Share / Share Target / Clipboard
- File System Access / File Input Fallback / File Handling Manifest-Erkennung
- Geolocation / Device Motion / Device Orientation / Vibration / Wake Lock
- Screen Orientation / Fullscreen / MediaDevices (`getUserMedia`)
- Web Bluetooth / Web NFC / Payment Request / Credential Management
- Storage Manager / BroadcastChannel / Web Locks / Web Workers / SharedWorker
- WebSocket Capability-Test / Fetch Streaming / Protocol Handler / Shortcuts / Launch Handler

## Plattformbesonderheiten

- **Android Chrome**: typischerweise beste PWA-Abdeckung für Install, Badging, Web Share, File System Access und teilweise Web NFC.
- **iOS Safari**: Install via Teilen-Menü; eingeschränkte Unterstützung für Background Sync, Push, File Handling, Badging und viele experimentelle APIs.
- **Desktop Chrome / Edge**: sehr gute Dev-/Debug-Unterstützung, aber Sensor-, Share- und mobilnahe APIs hängen von Gerät und OS ab.

## Features mit echter Server-Infrastruktur

Einige Features können in dieser Demo nur erklärt oder als Capability erkannt werden, weil zusätzliche Infrastruktur nötig wäre:

- **Push API**: benötigt Push-Service, Subscription-Management und VAPID-Schlüssel
- **WebSocket Echo**: optionaler Echo-Server nötig, z. B. `wss://echo.websocket.events`
- **Share Target / File Handlers / Protocol Handlers / Launch Handler**: Verhalten hängt vom installierten PWA-Modus und der Browser-Implementierung ab

## Manuelle Prüfschritte

1. App über `localhost` oder HTTPS laden
2. Dashboard prüfen: Secure Context, Online/Offline, Service Worker, Speicher
3. Install-Button bzw. Browser-Installationshinweise testen
4. Netzwerk im Browser-Devtool auf Offline schalten und App neu laden
5. `offline.html` bzw. gecachte App-Shell prüfen
6. Einzelne Feature-Karten testen und Logs beobachten
7. Zwei Tabs öffnen und BroadcastChannel ausprobieren
8. Demo-Queue offline füllen und online wieder abarbeiten lassen
