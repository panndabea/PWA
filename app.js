(() => {
  'use strict';

  const CACHE_VERSION = 'pwa-feature-lab-v1';
  const STORAGE_KEYS = {
    demoData: 'pwa-feature-lab:demo-data',
    queue: 'pwa-feature-lab:queue',
    logs: 'pwa-feature-lab:logs'
  };
  const CATEGORIES = ['Alle', 'Installation', 'Offline', 'Background', 'Device', 'Files', 'Sharing', 'Storage', 'System'];

  const state = {
    deferredPrompt: null,
    manifest: null,
    registration: null,
    activeCategory: 'Alle',
    searchTerm: '',
    demoData: readJSON(STORAGE_KEYS.demoData, null),
    queue: readJSON(STORAGE_KEYS.queue, []),
    logs: readJSON(STORAGE_KEYS.logs, []),
    sw: {
      registered: false,
      installed: false,
      activated: false,
      controlled: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
      cacheVersion: CACHE_VERSION,
      updateAvailable: false
    }
  };

  const elements = {
    installButton: document.querySelector('#install-button'),
    updateButton: document.querySelector('#update-button'),
    clearCacheButton: document.querySelector('#clear-cache-button'),
    testSupportedButton: document.querySelector('#test-supported-button'),
    resetDataButton: document.querySelector('#reset-data-button'),
    enqueueDemoButton: document.querySelector('#enqueue-demo-button'),
    saveDemoDataButton: document.querySelector('#save-demo-data-button'),
    clearLogsButton: document.querySelector('#clear-logs-button'),
    featureSearch: document.querySelector('#feature-search'),
    categoryFilters: document.querySelector('#category-filters'),
    featureGrid: document.querySelector('#feature-grid'),
    globalLog: document.querySelector('#global-log'),
    fileInput: document.querySelector('#file-input-fallback'),
    shareTargetBanner: document.querySelector('#share-target-banner'),
    protocolBanner: document.querySelector('#protocol-banner'),
    demoDataStatus: document.querySelector('#demo-data-status'),
    queueStatus: document.querySelector('#queue-status'),
    swLifecycleList: document.querySelector('#sw-lifecycle-list'),
    status: {
      installability: document.querySelector('#installability-status'),
      installabilityDetail: document.querySelector('#installability-detail'),
      standalone: document.querySelector('#standalone-status'),
      network: document.querySelector('#network-status'),
      sw: document.querySelector('#sw-status'),
      swDetail: document.querySelector('#sw-detail'),
      storage: document.querySelector('#storage-status'),
      storageDetail: document.querySelector('#storage-detail'),
      secure: document.querySelector('#secure-status'),
      secureDetail: document.querySelector('#secure-detail')
    }
  };

  const featureLogs = new Map();
  let broadcastChannel = null;
  let features = [];

  document.addEventListener('DOMContentLoaded', init);

  async function init() {
    bindUI();
    restoreLogs();
    renderCategoryFilters();
    initBroadcastDemo();
    parseIncomingShareOrProtocolData();
    await loadManifest();
    await registerServiceWorker();
    setupInstallPrompt();
    setupNetworkListeners();
    setupDisplayModeListeners();
    features = createFeatures();
    renderFeatures();
    updateDemoDataUI();
    await refreshStorageEstimate();
    await refreshServiceWorkerStatus();
    await fetchDemoData();
    await processQueue('initial');
    updateDashboard();
    logGlobal('info', 'App', 'PWA Feature Lab initialisiert.');
  }

  function bindUI() {
    elements.installButton.addEventListener('click', installApp);
    elements.updateButton.addEventListener('click', activateUpdate);
    elements.clearCacheButton.addEventListener('click', clearCachesAndReload);
    elements.testSupportedButton.addEventListener('click', testSupportedFeatures);
    elements.resetDataButton.addEventListener('click', resetDemoData);
    elements.enqueueDemoButton.addEventListener('click', () => queueDemoRequest('Manuell über UI eingereiht'));
    elements.saveDemoDataButton.addEventListener('click', saveDemoData);
    elements.clearLogsButton.addEventListener('click', clearLogs);
    elements.featureSearch.addEventListener('input', (event) => {
      state.searchTerm = event.target.value.trim().toLowerCase();
      renderFeatures();
    });
    elements.fileInput.addEventListener('change', handleFileInputSelection);

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      state.deferredPrompt = event;
      logGlobal('info', 'Install', 'beforeinstallprompt wurde ausgelöst.');
      updateDashboard();
      updateFeatureCardStatus('install-prompt');
    });

    window.addEventListener('appinstalled', () => {
      state.deferredPrompt = null;
      logGlobal('success', 'Install', 'Die App wurde installiert.');
      updateDashboard();
      updateFeatureCardStatus('install-prompt');
    });

    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        state.sw.controlled = true;
        logGlobal('info', 'Service Worker', 'Ein neuer Service Worker kontrolliert die Seite.');
        updateDashboard();
      });

      navigator.serviceWorker.addEventListener('message', (event) => {
        const data = event.data || {};
        if (data.type === 'SW_STATUS') {
          state.sw.installed = Boolean(data.payload && data.payload.installed);
          state.sw.activated = Boolean(data.payload && data.payload.activated);
          state.sw.cacheVersion = (data.payload && data.payload.cacheVersion) || CACHE_VERSION;
          updateDashboard();
          updateFeatureCardStatus('service-worker');
          return;
        }

        if (data.type === 'SW_EVENT') {
          const detail = String(data.payload || 'event');
          logGlobal('info', 'Service Worker', `Lifecycle-Ereignis: ${detail}`);
          if (detail === 'caches-cleared') {
            refreshStorageEstimate().catch(() => undefined);
          }
        }
      });
    }
  }

  function setupInstallPrompt() {
    updateDashboard();
  }

  function setupNetworkListeners() {
    window.addEventListener('online', () => {
      logGlobal('success', 'Netzwerk', 'Browser ist wieder online. Queue wird verarbeitet.');
      updateDashboard();
      processQueue('online').catch((error) => logGlobal('danger', 'Queue', error.message));
    });

    window.addEventListener('offline', () => {
      logGlobal('warning', 'Netzwerk', 'Browser ist offline. Requests werden lokal eingereiht.');
      updateDashboard();
    });
  }

  function setupDisplayModeListeners() {
    const query = window.matchMedia('(display-mode: standalone)');
    if (query && typeof query.addEventListener === 'function') {
      query.addEventListener('change', updateDashboard);
    }
  }

  function initBroadcastDemo() {
    if (!('BroadcastChannel' in window)) {
      return;
    }

    broadcastChannel = new BroadcastChannel('pwa-feature-lab');
    broadcastChannel.addEventListener('message', (event) => {
      const payload = event.data || {};
      const text = typeof payload === 'object' ? JSON.stringify(payload) : String(payload);
      appendFeatureLog('broadcast-channel', `Empfangen: ${text}`);
      logGlobal('info', 'BroadcastChannel', text);
    });
  }

  function renderCategoryFilters() {
    elements.categoryFilters.innerHTML = '';
    CATEGORIES.forEach((category) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip${state.activeCategory === category ? ' active' : ''}`;
      button.textContent = category;
      button.addEventListener('click', () => {
        state.activeCategory = category;
        renderCategoryFilters();
        renderFeatures();
      });
      elements.categoryFilters.appendChild(button);
    });
  }

  function parseIncomingShareOrProtocolData() {
    const params = new URLSearchParams(window.location.search);
    const sharePayload = ['title', 'text', 'url']
      .map((key) => {
        const value = params.get(key);
        return value ? `${key}: ${value}` : '';
      })
      .filter(Boolean);

    const protocolDemo = params.get('protocol-demo');
    const shortcut = params.get('shortcut');
    const source = params.get('source');

    if (sharePayload.length) {
      elements.shareTargetBanner.classList.remove('hidden');
      setNoticeContent(elements.shareTargetBanner, 'Share Target empfangen:', sharePayload);
      logGlobal('info', 'Share Target', `Empfangene Daten: ${sharePayload.join(' | ')}`);
    }

    if (protocolDemo || shortcut || source) {
      const lines = [];
      if (protocolDemo) {
        lines.push(`Protocol Handler Daten: ${protocolDemo}`);
      }
      if (shortcut) {
        lines.push(`Manifest Shortcut: ${shortcut}`);
      }
      if (source) {
        lines.push(`Startquelle: ${source}`);
      }
      elements.protocolBanner.classList.remove('hidden');
      setNoticeContent(elements.protocolBanner, 'Launch-Kontext erkannt:', lines);
      logGlobal('info', 'Launch', lines.join(' | '));
    }
  }

  async function loadManifest() {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) {
      logGlobal('warning', 'Manifest', 'Kein Manifest-Link gefunden.');
      return;
    }

    try {
      const response = await fetch(link.href, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`Manifest konnte nicht geladen werden (${response.status}).`);
      }
      state.manifest = await response.json();
      logGlobal('success', 'Manifest', 'Manifest erfolgreich geladen.');
    } catch (error) {
      logGlobal('danger', 'Manifest', error.message);
    }
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      logGlobal('warning', 'Service Worker', 'Service Worker werden in diesem Browser nicht unterstützt.');
      updateDashboard();
      return;
    }

    try {
      const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      state.registration = registration;
      state.sw.registered = true;
      logGlobal('success', 'Service Worker', 'Service Worker registriert.');

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        state.sw.updateAvailable = Boolean(installing);
        updateDashboard();
        if (!installing) {
          return;
        }
        logGlobal('info', 'Service Worker', 'Update gefunden.');
        installing.addEventListener('statechange', () => {
          logGlobal('info', 'Service Worker', `Installationsstatus: ${installing.state}`);
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            state.sw.updateAvailable = true;
            elements.updateButton.disabled = false;
            updateDashboard();
          }
        });
      });

      if (registration.waiting) {
        state.sw.updateAvailable = true;
        elements.updateButton.disabled = false;
      }

      await navigator.serviceWorker.ready;
      await refreshServiceWorkerStatus();
    } catch (error) {
      logGlobal('danger', 'Service Worker', error.message);
    }
  }

  async function refreshServiceWorkerStatus() {
    if (!navigator.serviceWorker || !state.registration) {
      updateDashboard();
      return;
    }

    state.sw.controlled = Boolean(navigator.serviceWorker.controller);
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'GET_STATUS' });
    } else if (state.registration.active) {
      state.sw.installed = true;
      state.sw.activated = true;
    }
    updateDashboard();
  }

  function updateDashboard() {
    const standalone = isStandaloneMode();
    const secure = isSecureContext === true;
    const installable = state.deferredPrompt ? 'Ja' : secure && state.sw.registered && state.manifest ? 'Potenziell' : 'Noch nicht';
    const installDetail = state.deferredPrompt
      ? 'beforeinstallprompt ist verfügbar.'
      : 'Ohne beforeinstallprompt: prüfe Manifest, Service Worker und Browserregeln.';

    elements.status.installability.textContent = installable;
    elements.status.installabilityDetail.textContent = installDetail;
    elements.status.standalone.textContent = standalone ? 'Ja' : 'Nein';
    elements.status.network.textContent = navigator.onLine ? 'Online' : 'Offline';
    elements.status.sw.textContent = state.sw.registered ? (state.sw.activated ? 'Aktiv' : 'Registriert') : 'Nicht verfügbar';
    elements.status.swDetail.textContent = `Installiert: ${toYesNo(state.sw.installed)} · Aktiviert: ${toYesNo(state.sw.activated)} · Kontrolliert: ${toYesNo(state.sw.controlled)} · Cache: ${state.sw.cacheVersion}`;
    elements.status.secure.textContent = secure ? 'Ja' : 'Nein';
    elements.status.secureDetail.textContent = secure ? 'Secure Context aktiv.' : 'Viele APIs bleiben ohne HTTPS/localhost deaktiviert.';
    elements.queueStatus.textContent = `Warteschlange: ${state.queue.length}`;
    elements.demoDataStatus.textContent = state.demoData
      ? `Lokale Demo-Daten gespeichert: ${new Date(state.demoData.savedAt).toLocaleString('de-DE')}`
      : 'Noch keine Demo-Daten gespeichert.';
    elements.swLifecycleList.innerHTML = [
      `Registrierung: ${toYesNo(state.sw.registered)}`,
      `Installiert: ${toYesNo(state.sw.installed)}`,
      `Aktiviert: ${toYesNo(state.sw.activated)}`,
      `Kontrolliert: ${toYesNo(state.sw.controlled)}`,
      `Cache-Version: ${state.sw.cacheVersion}`
    ]
      .map((item) => `<li>${item}</li>`)
      .join('');

    elements.installButton.disabled = !state.deferredPrompt;
    elements.updateButton.disabled = !state.sw.updateAvailable;
  }

  async function refreshStorageEstimate() {
    if (!navigator.storage || typeof navigator.storage.estimate !== 'function') {
      elements.status.storage.textContent = 'Nicht verfügbar';
      elements.status.storageDetail.textContent = 'Storage Manager API wird nicht unterstützt.';
      return;
    }

    try {
      const estimate = await navigator.storage.estimate();
      const usage = formatBytes(estimate.usage || 0);
      const quota = formatBytes(estimate.quota || 0);
      elements.status.storage.textContent = usage;
      elements.status.storageDetail.textContent = `Belegt: ${usage} / Verfügbar: ${quota}`;
    } catch (error) {
      elements.status.storage.textContent = 'Fehler';
      elements.status.storageDetail.textContent = error.message;
    }
  }

  function updateDemoDataUI() {
    updateDashboard();
  }

  function createFeatures() {
    const secure = isSecureContext === true;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const manifest = state.manifest;

    return [
      {
        id: 'service-worker',
        name: 'Service Worker',
        category: 'Installation',
        description: 'Registrierung, Kontrolle der Seite und Lifecycle-Status der PWA prüfen.',
        detect: () => statusFor('serviceWorker' in navigator, {
          details: state.sw.registered ? 'Registriert und Status im Dashboard sichtbar.' : 'Wird beim Start registriert, falls unterstützt.'
        }),
        test: async () => {
          await refreshServiceWorkerStatus();
          return `Registriert: ${toYesNo(state.sw.registered)}, aktiviert: ${toYesNo(state.sw.activated)}, kontrolliert: ${toYesNo(state.sw.controlled)}, Cache: ${state.sw.cacheVersion}`;
        }
      },
      {
        id: 'cache-api',
        name: 'Cache API',
        category: 'Offline',
        description: 'Testet die Cache API unabhängig vom Service Worker mit einem Demo-Eintrag.',
        detect: () => statusFor('caches' in window, { needsSecure: !secure }),
        test: async () => {
          if (!('caches' in window)) {
            throw new Error('Cache API nicht verfügbar.');
          }
          const cache = await caches.open(`${CACHE_VERSION}-manual-test`);
          const url = new URL('./demo-data.json?source=cache-test', window.location.href).toString();
          const response = await fetch('./demo-data.json', { cache: 'no-store' });
          await cache.put(url, response.clone());
          const match = await cache.match(url);
          return match ? 'Demo-Daten erfolgreich im Cache gespeichert.' : 'Cache-Test fehlgeschlagen.';
        }
      },
      {
        id: 'web-app-manifest',
        name: 'Web App Manifest',
        category: 'Installation',
        description: 'Liest das Manifest und zeigt zentrale PWA-Felder wie Icons, Shortcuts und Handler an.',
        detect: () => statusFor(Boolean(manifest), {
          details: manifest ? `${manifest.icons?.length || 0} Icons, ${manifest.shortcuts?.length || 0} Shortcuts.` : 'Manifest noch nicht geladen.'
        }),
        test: async () => {
          if (!manifest) {
            throw new Error('Manifest ist nicht geladen.');
          }
          return `display=${manifest.display}, display_override=${(manifest.display_override || []).join(', ')}, share_target=${toYesNo(Boolean(manifest.share_target))}`;
        }
      },
      {
        id: 'install-prompt',
        name: 'Install Prompt',
        category: 'Installation',
        description: 'Zeigt, ob beforeinstallprompt verfügbar ist und bietet Installation per Button an.',
        detect: () => statusFor(Boolean(state.deferredPrompt), {
          warning: !state.deferredPrompt,
          details: state.deferredPrompt ? 'Install-Event ist verfügbar.' : 'Viele Browser, besonders iOS Safari, zeigen keinen programmatischen Install-Prompt.'
        }),
        test: async () => {
          if (!state.deferredPrompt) {
            return 'Kein beforeinstallprompt-Event verfügbar. Nutze ggf. Browser-Menü oder Homescreen-Dialog.';
          }
          return 'Install-Button oben kann jetzt verwendet werden.';
        }
      },
      {
        id: 'notifications',
        name: 'Notifications API',
        category: 'Background',
        description: 'Fordert optional Berechtigung an und zeigt eine Demo-Benachrichtigung über den Service Worker.',
        detect: () => statusFor('Notification' in window, {
          needsSecure: !secure,
          needsPermission: 'Notification' in window && Notification.permission !== 'granted',
          details: 'Benötigt meist Nutzerinteraktion und HTTPS.'
        }),
        test: async () => {
          if (!('Notification' in window)) {
            throw new Error('Notifications API nicht verfügbar.');
          }
          const permission = await Notification.requestPermission();
          if (permission !== 'granted') {
            return `Permission-Status: ${permission}`;
          }
          if (state.registration && typeof state.registration.showNotification === 'function') {
            await state.registration.showNotification('PWA Feature Lab', {
              body: 'Die Demo-Benachrichtigung wurde erfolgreich ausgelöst.',
              icon: './assets/icons/icon-192.png',
              badge: './assets/icons/icon-192.png'
            });
            return 'Demo-Benachrichtigung ausgelöst.';
          }
          return 'Permission erteilt, aber Service Worker Notification-Handling fehlt.';
        }
      },
      {
        id: 'push-api',
        name: 'Push API',
        category: 'Background',
        description: 'Erkennt Push-Fähigkeiten, erklärt aber, dass echter Push einen Server mit VAPID benötigt.',
        detect: () => statusFor('PushManager' in window, {
          needsSecure: !secure,
          details: 'Capability-Erkennung nur lokal; für echten Push ist Server-Infrastruktur nötig.'
        }),
        test: async () => `PushManager vorhanden: ${toYesNo('PushManager' in window)}. Für echte Push-Nachrichten sind Subscription-Endpunkte und VAPID nötig.`
      },
      {
        id: 'background-sync',
        name: 'Background Sync',
        category: 'Background',
        description: 'Versucht, eine One-off-Sync-Registrierung anzulegen, falls der Browser sie unterstützt.',
        detect: () => statusFor(Boolean(state.registration && 'sync' in state.registration), {
          needsSecure: !secure,
          details: 'Nicht in allen Browsern verfügbar, insbesondere selten auf iOS.'
        }),
        test: async () => {
          if (!state.registration || !('sync' in state.registration)) {
            throw new Error('Background Sync wird nicht unterstützt.');
          }
          await state.registration.sync.register('pwa-feature-lab-sync');
          return 'Sync-Tag registriert: pwa-feature-lab-sync';
        }
      },
      {
        id: 'periodic-sync',
        name: 'Periodic Background Sync',
        category: 'Background',
        description: 'Capability-Erkennung für periodische Hintergrund-Synchronisierung.',
        detect: () => statusFor(Boolean(state.registration && 'periodicSync' in state.registration), {
          needsSecure: !secure,
          details: 'Oft experimentell und nur in wenigen Browsern vorhanden.'
        }),
        test: async () => {
          if (!state.registration || !('periodicSync' in state.registration)) {
            throw new Error('Periodic Background Sync nicht verfügbar.');
          }
          if (typeof navigator.permissions?.query === 'function') {
            const permissionStatus = await navigator.permissions.query({ name: 'periodic-background-sync' });
            return `Permission-Status: ${permissionStatus.state}`;
          }
          return 'API vorhanden, Permissions API fehlt.';
        }
      },
      {
        id: 'badging',
        name: 'Badging API',
        category: 'Installation',
        description: 'Setzt testweise ein App-Badge und entfernt es anschließend wieder.',
        detect: () => statusFor('setAppBadge' in navigator, {
          onlyInstalled: 'setAppBadge' in navigator && !isStandaloneMode(),
          details: 'Badging ist meist nur in installierten PWAs sichtbar.'
        }),
        test: async () => {
          if (!('setAppBadge' in navigator)) {
            throw new Error('Badging API nicht verfügbar.');
          }
          await navigator.setAppBadge(3);
          await delay(1200);
          if ('clearAppBadge' in navigator) {
            await navigator.clearAppBadge();
          }
          return 'App-Badge wurde kurz gesetzt.';
        }
      },
      {
        id: 'web-share',
        name: 'Web Share API',
        category: 'Sharing',
        description: 'Teilt eine kurze Demo-Nachricht über das native Share-Sheet.',
        detect: () => statusFor(typeof navigator.share === 'function', {
          needsSecure: !secure,
          details: 'Besonders nützlich auf Mobilgeräten.'
        }),
        test: async () => {
          if (typeof navigator.share !== 'function') {
            throw new Error('Web Share API nicht verfügbar.');
          }
          await navigator.share({
            title: 'PWA Feature Lab',
            text: 'Ich teste gerade PWA-Funktionen im Browser.',
            url: window.location.href
          });
          return 'Share-Dialog wurde ausgelöst.';
        }
      },
      {
        id: 'share-target',
        name: 'Web Share Target Handling',
        category: 'Sharing',
        description: 'Liest geteilte Inhalte aus URL-Parametern, die vom Share Target Manifest gesetzt werden.',
        detect: () => statusFor(Boolean(manifest?.share_target), {
          details: manifest?.share_target ? 'Manifest enthält share_target. Eingehende Daten werden als Banner angezeigt.' : 'Kein share_target im Manifest vorhanden.'
        }),
        test: async () => {
          const params = new URLSearchParams(window.location.search);
          return ['title', 'text', 'url']
            .map((key) => (params.get(key) ? `${key}=${params.get(key)}` : ''))
            .filter(Boolean)
            .join(', ') || 'Derzeit keine Share-Parameter in der URL.';
        }
      },
      {
        id: 'clipboard',
        name: 'Clipboard API',
        category: 'Sharing',
        description: 'Schreibt einen Text in die Zwischenablage und liest ihn wieder aus.',
        detect: () => statusFor(Boolean(navigator.clipboard), {
          needsSecure: !secure,
          needsPermission: Boolean(navigator.clipboard),
          details: 'Lesen/Schreiben kann je nach Browser separate Rechte erfordern.'
        }),
        test: async () => {
          if (!navigator.clipboard) {
            throw new Error('Clipboard API nicht verfügbar.');
          }
          const text = `PWA Feature Lab @ ${new Date().toLocaleTimeString('de-DE')}`;
          await navigator.clipboard.writeText(text);
          const readBack = typeof navigator.clipboard.readText === 'function' ? await navigator.clipboard.readText() : '(Lesen nicht unterstützt)';
          return `Geschrieben: ${text}\nGelesen: ${readBack}`;
        }
      },
      {
        id: 'file-system-access',
        name: 'File System Access API',
        category: 'Files',
        description: 'Öffnet einen Dateiwähler über die moderne File System Access API, falls vorhanden.',
        detect: () => statusFor(typeof window.showOpenFilePicker === 'function', {
          needsSecure: !secure,
          details: 'Vor allem in Chromium-basierten Browsern verfügbar.'
        }),
        test: async () => {
          if (typeof window.showOpenFilePicker !== 'function') {
            throw new Error('File System Access API nicht verfügbar.');
          }
          const [handle] = await window.showOpenFilePicker({ multiple: false });
          return `Datei gewählt: ${handle.name}`;
        }
      },
      {
        id: 'file-input',
        name: 'File Input Fallback',
        category: 'Files',
        description: 'Fallback-Dateiauswahl per klassischem <input type="file">.',
        detect: () => statusFor(Boolean(elements.fileInput), { details: 'Funktioniert breit und ohne moderne Dateisystem-APIs.' }),
        test: async () => {
          elements.fileInput.click();
          return 'Dateiauswahl geöffnet. Wähle eine Datei, um Details im Log zu sehen.';
        }
      },
      {
        id: 'file-handlers',
        name: 'File Handling API Manifest-Erkennung',
        category: 'Files',
        description: 'Erklärt die im Manifest definierten Dateitypen für installierte PWAs.',
        detect: () => statusFor(Boolean(manifest?.file_handlers?.length), {
          details: manifest?.file_handlers?.length ? `${manifest.file_handlers.length} File-Handler im Manifest.` : 'Kein file_handlers-Eintrag im Manifest.'
        }),
        test: async () => JSON.stringify(manifest?.file_handlers || [], null, 2)
      },
      {
        id: 'geolocation',
        name: 'Geolocation API',
        category: 'Device',
        description: 'Fragt die aktuelle Position einmalig ab.',
        detect: () => statusFor(Boolean(navigator.geolocation), {
          needsSecure: !secure,
          needsPermission: Boolean(navigator.geolocation),
          details: 'Standortfreigabe ist browser- und OS-abhängig.'
        }),
        test: async () => {
          if (!navigator.geolocation) {
            throw new Error('Geolocation API nicht verfügbar.');
          }
          const position = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 });
          });
          return `Lat: ${position.coords.latitude.toFixed(4)}, Lon: ${position.coords.longitude.toFixed(4)}`;
        }
      },
      {
        id: 'device-motion',
        name: 'Device Motion / Device Orientation',
        category: 'Device',
        description: 'Prüft Sensor-Events und berücksichtigt iOS-Permission-Flows.',
        detect: () => statusFor('DeviceMotionEvent' in window || 'DeviceOrientationEvent' in window, {
          needsPermission: ios,
          details: ios ? 'iOS verlangt oft requestPermission() nach Nutzerinteraktion.' : 'Je nach Gerät nur auf Mobilgeräten sinnvoll.'
        }),
        test: async () => {
          const results = [];
          if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
            results.push(`Motion Permission: ${await DeviceMotionEvent.requestPermission()}`);
          }
          if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
            results.push(`Orientation Permission: ${await DeviceOrientationEvent.requestPermission()}`);
          }
          const orientation = await new Promise((resolve) => {
            let resolved = false;
            const handler = (event) => {
              if (resolved) {
                return;
              }
              resolved = true;
              window.removeEventListener('deviceorientation', handler);
              resolve(`alpha=${formatMaybeNumber(event.alpha)}, beta=${formatMaybeNumber(event.beta)}, gamma=${formatMaybeNumber(event.gamma)}`);
            };
            window.addEventListener('deviceorientation', handler, { once: true });
            window.setTimeout(() => {
              if (!resolved) {
                window.removeEventListener('deviceorientation', handler);
                resolve('Keine DeviceOrientation-Daten empfangen.');
              }
            }, 3000);
          });
          results.push(orientation);
          return results.join('\n');
        }
      },
      {
        id: 'vibration',
        name: 'Vibration API',
        category: 'Device',
        description: 'Löst ein kurzes Vibrationsmuster aus, wenn das Gerät es unterstützt.',
        detect: () => statusFor(typeof navigator.vibrate === 'function', { details: 'Vor allem auf Android-Geräten relevant.' }),
        test: async () => {
          if (typeof navigator.vibrate !== 'function') {
            throw new Error('Vibration API nicht verfügbar.');
          }
          navigator.vibrate([120, 60, 120]);
          return 'Vibrationsmuster ausgelöst.';
        }
      },
      {
        id: 'wake-lock',
        name: 'Wake Lock API',
        category: 'Device',
        description: 'Versucht, den Bildschirm kurz wach zu halten.',
        detect: () => statusFor(Boolean(navigator.wakeLock), {
          needsSecure: !secure,
          details: 'Kann vom OS oder Energiesparmodus blockiert werden.'
        }),
        test: async () => {
          if (!navigator.wakeLock) {
            throw new Error('Wake Lock API nicht verfügbar.');
          }
          const sentinel = await navigator.wakeLock.request('screen');
          await delay(1500);
          await sentinel.release();
          return 'Wake Lock kurz angefordert und wieder freigegeben.';
        }
      },
      {
        id: 'screen-orientation',
        name: 'Screen Orientation API',
        category: 'Device',
        description: 'Liest die aktuelle Ausrichtung und versucht optional ein Lock.',
        detect: () => statusFor(Boolean(screen.orientation), {
          details: 'Locking benötigt häufig Fullscreen oder installierten Modus.'
        }),
        test: async () => {
          if (!screen.orientation) {
            throw new Error('Screen Orientation API nicht verfügbar.');
          }
          const current = `${screen.orientation.type} @ ${screen.orientation.angle}°`;
          if (typeof screen.orientation.lock === 'function') {
            try {
              await screen.orientation.lock('portrait-primary');
              await delay(500);
              if (typeof screen.orientation.unlock === 'function') {
                screen.orientation.unlock();
              }
              return `${current}\nLock auf portrait-primary versucht.`;
            } catch (error) {
              return `${current}\nLock fehlgeschlagen: ${error.message}`;
            }
          }
          return current;
        }
      },
      {
        id: 'fullscreen',
        name: 'Fullscreen API',
        category: 'System',
        description: 'Wechselt kurz in den Vollbildmodus und wieder zurück.',
        detect: () => statusFor(Boolean(document.documentElement.requestFullscreen), { details: 'Benötigt Nutzerinteraktion.' }),
        test: async () => {
          if (!document.documentElement.requestFullscreen) {
            throw new Error('Fullscreen API nicht verfügbar.');
          }
          await document.documentElement.requestFullscreen();
          await delay(700);
          if (document.fullscreenElement && document.exitFullscreen) {
            await document.exitFullscreen();
          }
          return 'Vollbildmodus kurz aktiviert.';
        }
      },
      {
        id: 'media-devices',
        name: 'MediaDevices getUserMedia',
        category: 'Device',
        description: 'Prüft Kamera- und Mikrofonzugriff per Teststream.',
        detect: () => statusFor(Boolean(navigator.mediaDevices?.getUserMedia), {
          needsSecure: !secure,
          needsPermission: Boolean(navigator.mediaDevices?.getUserMedia),
          details: 'Kamera/Mikrofon werden nach Bestätigung sofort wieder freigegeben.'
        }),
        test: async () => {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('getUserMedia nicht verfügbar.');
          }
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          const tracks = stream.getTracks().map((track) => `${track.kind}:${track.readyState}`);
          stream.getTracks().forEach((track) => track.stop());
          return `Stream erhalten: ${tracks.join(', ')}`;
        }
      },
      {
        id: 'bluetooth',
        name: 'Web Bluetooth Capability',
        category: 'Device',
        description: 'Erkennt Web Bluetooth, ohne ein Pairing zu erzwingen.',
        detect: () => statusFor(Boolean(navigator.bluetooth), {
          needsSecure: !secure,
          details: 'Viele Browser unterstützen nur Capability-Erkennung.'
        }),
        test: async () => `navigator.bluetooth vorhanden: ${toYesNo(Boolean(navigator.bluetooth))}. Kein Pairing wird automatisch gestartet.`
      },
      {
        id: 'nfc',
        name: 'Web NFC Capability',
        category: 'Device',
        description: 'Capability-Erkennung für NDEFReader.',
        detect: () => statusFor('NDEFReader' in window, {
          needsSecure: !secure,
          details: 'Web NFC ist bislang auf wenigen Android-Browsern verfügbar.'
        }),
        test: async () => {
          if (!('NDEFReader' in window)) {
            throw new Error('Web NFC nicht verfügbar.');
          }
          return 'NDEFReader ist vorhanden. Zum Lesen/Schreiben ist reale Hardware erforderlich.';
        }
      },
      {
        id: 'payment-request',
        name: 'Payment Request API',
        category: 'System',
        description: 'Erkennt die Payment Request API, ohne einen echten Zahlungsvorgang durchzuführen.',
        detect: () => statusFor('PaymentRequest' in window, {
          needsSecure: !secure,
          details: 'Verfügbarkeit ist browser- und regionabhängig.'
        }),
        test: async () => `PaymentRequest vorhanden: ${toYesNo('PaymentRequest' in window)}`
      },
      {
        id: 'credentials',
        name: 'Credential Management API',
        category: 'System',
        description: 'Capability-Erkennung für navigator.credentials.',
        detect: () => statusFor(Boolean(navigator.credentials), {
          needsSecure: !secure,
          details: 'Je nach Browser für Passkeys, Passwords oder FedCM nutzbar.'
        }),
        test: async () => `navigator.credentials vorhanden: ${toYesNo(Boolean(navigator.credentials))}`
      },
      {
        id: 'storage-manager',
        name: 'Storage Manager API',
        category: 'Storage',
        description: 'Zeigt estimate(), persisted() und persist()-Möglichkeiten an.',
        detect: () => statusFor(Boolean(navigator.storage), { details: 'estimate() liefert Quota und Usage; persist() kann um beständigen Speicher bitten.' }),
        test: async () => {
          if (!navigator.storage) {
            throw new Error('Storage Manager API nicht verfügbar.');
          }
          const estimate = typeof navigator.storage.estimate === 'function' ? await navigator.storage.estimate() : {};
          const persisted = typeof navigator.storage.persisted === 'function' ? await navigator.storage.persisted() : 'unbekannt';
          const persistResult = typeof navigator.storage.persist === 'function' ? await navigator.storage.persist() : 'nicht unterstützt';
          await refreshStorageEstimate();
          return `usage=${formatBytes(estimate.usage || 0)}, quota=${formatBytes(estimate.quota || 0)}, persisted=${persisted}, persist()=${persistResult}`;
        }
      },
      {
        id: 'broadcast-channel',
        name: 'BroadcastChannel Demo',
        category: 'Sharing',
        description: 'Sendet eine Nachricht über BroadcastChannel – ideal für mehrere Tabs.',
        detect: () => statusFor('BroadcastChannel' in window, { details: 'Öffne die App in einem zweiten Tab, um den Austausch zu sehen.' }),
        test: async () => {
          if (!('BroadcastChannel' in window)) {
            throw new Error('BroadcastChannel nicht verfügbar.');
          }
          const payload = `Ping ${new Date().toLocaleTimeString('de-DE')}`;
          (broadcastChannel || new BroadcastChannel('pwa-feature-lab')).postMessage({ source: 'feature-card', payload });
          return `Nachricht gesendet: ${payload}`;
        }
      },
      {
        id: 'web-locks',
        name: 'Web Locks API',
        category: 'System',
        description: 'Versucht, einen exklusiven Lock kurz zu reservieren.',
        detect: () => statusFor(Boolean(navigator.locks), { details: 'Hilfreich zur Koordination zwischen Tabs oder Workern.' }),
        test: async () => {
          if (!navigator.locks) {
            throw new Error('Web Locks API nicht verfügbar.');
          }
          const result = await navigator.locks.request('pwa-feature-lab-lock', async () => {
            await delay(250);
            return 'Lock erfolgreich gehalten und wieder freigegeben.';
          });
          return result;
        }
      },
      {
        id: 'web-worker',
        name: 'Web Workers Demo',
        category: 'Background',
        description: 'Startet einen Worker per Blob und rechnet einen kleinen Demo-Wert aus.',
        detect: () => statusFor('Worker' in window, { details: 'Worker laufen in einem separaten Thread.' }),
        test: async () => {
          if (!('Worker' in window)) {
            throw new Error('Web Worker nicht verfügbar.');
          }
          const workerCode = `self.onmessage = (event) => { const total = event.data.values.reduce((sum, item) => sum + item, 0); self.postMessage({ total }); };`;
          const worker = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })));
          const total = await new Promise((resolve, reject) => {
            worker.onmessage = (event) => resolve(event.data.total);
            worker.onerror = reject;
            worker.postMessage({ values: [2, 4, 6, 8] });
          });
          worker.terminate();
          return `Worker-Ergebnis: ${total}`;
        }
      },
      {
        id: 'shared-worker',
        name: 'SharedWorker Capability',
        category: 'Background',
        description: 'Erkennt SharedWorker und versucht einen minimalen Blob-Test.',
        detect: () => statusFor('SharedWorker' in window, { details: 'SharedWorker eignet sich für tabübergreifende Kommunikation.' }),
        test: async () => {
          if (!('SharedWorker' in window)) {
            throw new Error('SharedWorker nicht verfügbar.');
          }
          const workerCode = `onconnect = (event) => { const port = event.ports[0]; port.onmessage = (msg) => port.postMessage('SharedWorker Echo: ' + msg.data); };`;
          const worker = new SharedWorker(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })));
          const message = await new Promise((resolve) => {
            worker.port.onmessage = (event) => resolve(event.data);
            worker.port.start();
            worker.port.postMessage('Hallo');
          });
          worker.port.close();
          return message;
        }
      },
      {
        id: 'websocket',
        name: 'WebSocket Demo',
        category: 'Background',
        description: 'Prüft WebSocket und erklärt, dass ein optionaler Echo-Server benötigt wird.',
        detect: () => statusFor('WebSocket' in window, { details: 'Optional mit Echo-Server wie wss://echo.websocket.events testbar.' }),
        test: async () => {
          if (!('WebSocket' in window)) {
            throw new Error('WebSocket nicht verfügbar.');
          }
          const endpoint = window.prompt('Optionalen Echo-WebSocket angeben:', 'wss://echo.websocket.events');
          if (!endpoint) {
            return 'Kein Echo-Server angegeben. Capability-Erkennung erfolgreich.';
          }
          const socket = new WebSocket(endpoint);
          const result = await new Promise((resolve, reject) => {
            const timer = window.setTimeout(() => reject(new Error('Timeout beim WebSocket-Test.')), 6000);
            socket.addEventListener('open', () => socket.send('PWA Feature Lab Test'));
            socket.addEventListener('message', (event) => {
              window.clearTimeout(timer);
              socket.close();
              resolve(`Echo empfangen: ${event.data}`);
            });
            socket.addEventListener('error', () => {
              window.clearTimeout(timer);
              reject(new Error('WebSocket-Verbindung fehlgeschlagen.'));
            });
          });
          return result;
        }
      },
      {
        id: 'fetch-streaming',
        name: 'Fetch Streaming Capability',
        category: 'System',
        description: 'Prüft ReadableStream-basierte Responses lokal im Browser.',
        detect: () => statusFor('ReadableStream' in window, { details: 'Streaming ist für große Antworten oder progressive UIs nützlich.' }),
        test: async () => {
          if (!('ReadableStream' in window)) {
            throw new Error('ReadableStream nicht verfügbar.');
          }
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('Chunk 1 · '));
              controller.enqueue(new TextEncoder().encode('Chunk 2'));
              controller.close();
            }
          });
          const response = new Response(stream);
          return await response.text();
        }
      },
      {
        id: 'protocol-handler',
        name: 'URL Protocol Handler Demo',
        category: 'Installation',
        description: 'Erklärt den registrierten web+pwafeaturelab-Protocol-Handler aus dem Manifest.',
        detect: () => statusFor(Boolean(manifest?.protocol_handlers?.length), {
          onlyInstalled: Boolean(manifest?.protocol_handlers?.length) && !isStandaloneMode(),
          details: manifest?.protocol_handlers?.length ? `Registriert: ${manifest.protocol_handlers[0].protocol}` : 'Kein Protocol Handler im Manifest.'
        }),
        test: async () => JSON.stringify(manifest?.protocol_handlers || [], null, 2)
      },
      {
        id: 'shortcuts',
        name: 'Manifest Shortcuts',
        category: 'Installation',
        description: 'Zeigt die Shortcut-Definitionen aus dem Manifest an und erklärt ihren Nutzen.',
        detect: () => statusFor(Boolean(manifest?.shortcuts?.length), {
          onlyInstalled: Boolean(manifest?.shortcuts?.length) && !isStandaloneMode(),
          details: manifest?.shortcuts?.length ? `${manifest.shortcuts.length} Shortcut(s) definiert.` : 'Keine Shortcuts konfiguriert.'
        }),
        test: async () => JSON.stringify(manifest?.shortcuts || [], null, 2)
      },
      {
        id: 'launch-handler',
        name: 'Launch Handler',
        category: 'Installation',
        description: 'Erkennt den launch_handler-Eintrag im Manifest und zeigt Launch-Kontext aus der URL an.',
        detect: () => statusFor(Boolean(manifest?.launch_handler), {
          details: manifest?.launch_handler ? `client_mode=${(manifest.launch_handler.client_mode || []).join(', ')}` : 'Kein launch_handler im Manifest.'
        }),
        test: async () => JSON.stringify(manifest?.launch_handler || {}, null, 2)
      },
      {
        id: 'offline-queue',
        name: 'Offline Request Queue',
        category: 'Offline',
        description: 'Simuliert Requests im localStorage und arbeitet sie bei Online-Rückkehr ab.',
        detect: () => statusFor(true, { details: 'Graceful Degradation über localStorage – auch ohne Background Sync nutzbar.' }),
        test: async () => {
          queueDemoRequest(`Feature-Karte ${new Date().toISOString()}`);
          await processQueue('manual-test');
          return `Queue-Länge nach Test: ${state.queue.length}`;
        }
      },
      {
        id: 'local-storage',
        name: 'Lokale Demo-Daten',
        category: 'Storage',
        description: 'Speichert sinnvolle Demo-Daten lokal, um Offline-Nutzung sichtbar zu machen.',
        detect: () => statusFor(Boolean(window.localStorage), { details: 'Die Demo verwendet localStorage für Queue, Logs und lokale Daten.' }),
        test: async () => {
          saveDemoData();
          return JSON.stringify(state.demoData, null, 2);
        }
      }
    ];
  }

  function renderFeatures() {
    elements.featureGrid.innerHTML = '';
    const filtered = features.filter((feature) => {
      const matchesCategory = state.activeCategory === 'Alle' || feature.category === state.activeCategory;
      const term = state.searchTerm;
      const haystack = `${feature.name} ${feature.category} ${feature.description}`.toLowerCase();
      return matchesCategory && (!term || haystack.includes(term));
    });

    if (!filtered.length) {
      const empty = document.createElement('article');
      empty.className = 'feature-card';
      empty.innerHTML = '<h3>Keine Treffer</h3><p class="feature-description">Passe Suche oder Kategorie an.</p>';
      elements.featureGrid.appendChild(empty);
      return;
    }

    filtered.forEach((feature) => {
      const support = feature.detect();
      const article = document.createElement('article');
      article.className = 'feature-card';
      article.id = feature.id;
      article.innerHTML = `
        <div class="feature-header">
          <div class="feature-title-wrap">
            <span class="eyebrow">${escapeHTML(feature.category)}</span>
            <h3>${escapeHTML(feature.name)}</h3>
          </div>
          <div class="badges">
            <span class="badge ${support.cssClass}">${escapeHTML(support.label)}</span>
          </div>
        </div>
        <p class="feature-description">${escapeHTML(feature.description)}</p>
        <p class="feature-meta">${escapeHTML(support.details)}</p>
        <div class="feature-actions">
          <button type="button" data-feature-test="${feature.id}">Test starten</button>
        </div>
        <pre class="feature-log" id="log-${feature.id}">${escapeHTML(featureLogs.get(feature.id) || 'Bereit für den Test.')}</pre>
      `;
      const button = article.querySelector('[data-feature-test]');
      button.disabled = !feature.test;
      button.addEventListener('click', () => runFeatureTest(feature.id));
      elements.featureGrid.appendChild(article);
    });
  }

  function updateFeatureCardStatus(featureId) {
    if (!features.length || !features.find((entry) => entry.id === featureId)) {
      return;
    }
    renderFeatures();
  }

  async function runFeatureTest(featureId) {
    const feature = features.find((entry) => entry.id === featureId);
    if (!feature || !feature.test) {
      return;
    }

    appendFeatureLog(featureId, 'Test läuft…');
    try {
      const result = await feature.test();
      appendFeatureLog(featureId, result || 'Test abgeschlossen.');
      logGlobal('success', feature.name, result || 'Test erfolgreich.');
    } catch (error) {
      appendFeatureLog(featureId, `Fehler: ${error.message}`);
      logGlobal('danger', feature.name, error.message);
    } finally {
      refreshStorageEstimate().catch(() => undefined);
      updateDashboard();
      renderFeatures();
    }
  }

  async function testSupportedFeatures() {
    const supported = features.filter((feature) => feature.detect().available && feature.test);
    logGlobal('info', 'Batch', `${supported.length} unterstützte Features werden nacheinander getestet.`);
    for (const feature of supported) {
      // Viele API-Tests öffnen Berechtigungsdialoge oder UI-Sheets und müssen deshalb sequenziell laufen.
      // eslint-disable-next-line no-await-in-loop
      await runFeatureTest(feature.id);
    }
  }

  async function installApp() {
    if (!state.deferredPrompt) {
      logGlobal('warning', 'Install', 'Kein Install-Prompt verfügbar.');
      return;
    }

    try {
      await state.deferredPrompt.prompt();
      const outcome = await state.deferredPrompt.userChoice;
      logGlobal('info', 'Install', `Installationsentscheidung: ${outcome.outcome}`);
      state.deferredPrompt = null;
      updateDashboard();
      renderFeatures();
    } catch (error) {
      logGlobal('danger', 'Install', error.message);
    }
  }

  async function activateUpdate() {
    if (!state.registration?.waiting) {
      logGlobal('warning', 'Service Worker', 'Kein wartendes Update gefunden.');
      return;
    }

    state.registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    logGlobal('info', 'Service Worker', 'skipWaiting an wartenden Worker gesendet.');
  }

  async function clearCachesAndReload() {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHES' });
      }
      logGlobal('success', 'Cache', 'Caches gelöscht. Seite wird neu geladen.');
      await delay(400);
      window.location.reload();
    } catch (error) {
      logGlobal('danger', 'Cache', error.message);
    }
  }

  function queueDemoRequest(reason) {
    const request = {
      id: cryptoRandomId(),
      queuedAt: new Date().toISOString(),
      reason
    };
    state.queue.push(request);
    persistJSON(STORAGE_KEYS.queue, state.queue);
    updateDashboard();
    appendFeatureLog('offline-queue', `Eingereiht: ${request.reason}`);
  }

  async function processQueue(source) {
    if (!navigator.onLine || !state.queue.length) {
      updateDashboard();
      return;
    }

    const processed = [];
    while (state.queue.length) {
      const item = state.queue.shift();
      processed.push(item);
      // eslint-disable-next-line no-await-in-loop
      await delay(150);
    }
    persistJSON(STORAGE_KEYS.queue, state.queue);
    appendFeatureLog('offline-queue', `${processed.length} Request(s) verarbeitet (${source}).`);
    logGlobal('success', 'Queue', `${processed.length} wartende Requests verarbeitet.`);
    updateDashboard();
  }

  function saveDemoData() {
    state.demoData = {
      savedAt: new Date().toISOString(),
      browser: navigator.userAgent,
      standalone: isStandaloneMode(),
      online: navigator.onLine,
      notes: ['Manifest geladen', 'Queue lokal gespeichert', 'Feature-Cards aktiv']
    };
    persistJSON(STORAGE_KEYS.demoData, state.demoData);
    updateDemoDataUI();
    appendFeatureLog('local-storage', 'Demo-Daten lokal gespeichert.');
    logGlobal('success', 'Storage', 'Demo-Daten in localStorage gespeichert.');
  }

  async function fetchDemoData() {
    try {
      const response = await fetch('./demo-data.json', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`demo-data.json konnte nicht geladen werden (${response.status}).`);
      }
      const payload = await response.json();
      appendFeatureLog('cache-api', `Demo-Daten geladen: ${payload.items.length} Einträge.`);
    } catch (error) {
      appendFeatureLog('cache-api', `Netzwerk-/Cache-Hinweis: ${error.message}`);
    }
  }

  function resetDemoData() {
    state.demoData = null;
    state.queue = [];
    featureLogs.clear();
    state.logs = [];
    try {
      [STORAGE_KEYS.demoData, STORAGE_KEYS.queue, STORAGE_KEYS.logs].forEach((key) => localStorage.removeItem(key));
    } catch (error) {
      console.warn('Reset local data failed:', error);
    }
    elements.globalLog.textContent = '';
    updateDemoDataUI();
    renderFeatures();
    logGlobal('info', 'Reset', 'Demo-Daten, Queue und Logs wurden zurückgesetzt.');
  }

  function clearLogs() {
    state.logs = [];
    featureLogs.clear();
    persistJSON(STORAGE_KEYS.logs, state.logs);
    elements.globalLog.textContent = '';
    renderFeatures();
  }

  function restoreLogs() {
    elements.globalLog.textContent = state.logs.join('\n');
  }

  function appendFeatureLog(featureId, message) {
    const stamp = `[${new Date().toLocaleTimeString('de-DE')}] ${message}`;
    const current = featureLogs.get(featureId) || '';
    featureLogs.set(featureId, current ? `${current}\n${stamp}` : stamp);
    const target = document.querySelector(`#log-${CSS.escape(featureId)}`);
    if (target) {
      target.textContent = featureLogs.get(featureId);
      target.scrollTop = target.scrollHeight;
    }
  }

  function logGlobal(level, scope, message) {
    const stamp = `[${new Date().toLocaleTimeString('de-DE')}] [${level.toUpperCase()}] ${scope}: ${message}`;
    state.logs.push(stamp);
    state.logs = state.logs.slice(-120);
    persistJSON(STORAGE_KEYS.logs, state.logs);
    elements.globalLog.textContent = state.logs.join('\n');
    elements.globalLog.scrollTop = elements.globalLog.scrollHeight;
  }

  function handleFileInputSelection(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length) {
      appendFeatureLog('file-input', 'Keine Datei ausgewählt.');
      return;
    }
    const details = files.map((file) => `${file.name} (${file.type || 'unbekannter Typ'}, ${formatBytes(file.size)})`).join('\n');
    appendFeatureLog('file-input', details);
    logGlobal('success', 'Files', `${files.length} Datei(en) über Fallback ausgewählt.`);
    event.target.value = '';
  }

  function readJSON(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function persistJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn(`Persisting ${key} failed:`, error);
    }
  }

  function statusFor(supported, options = {}) {
    if (!supported) {
      return {
        available: false,
        label: options.needsSecure ? 'Braucht HTTPS' : options.needsPermission ? 'Braucht Permission' : 'Nicht verfügbar',
        cssClass: options.needsSecure ? 'warning' : 'unavailable',
        details: options.details || 'Die API ist in diesem Browser nicht vorhanden.'
      };
    }

    if (options.onlyInstalled) {
      return {
        available: true,
        label: 'Nur installiert',
        cssClass: 'warning',
        details: options.details || 'Am besten in einer installierten PWA testbar.'
      };
    }

    if (options.needsPermission) {
      return {
        available: true,
        label: 'Braucht Permission',
        cssClass: 'warning',
        details: options.details || 'Nutzerfreigabe erforderlich.'
      };
    }

    if (options.needsSecure) {
      return {
        available: true,
        label: 'Braucht HTTPS',
        cssClass: 'warning',
        details: options.details || 'Nur im sicheren Kontext nutzbar.'
      };
    }

    if (options.warning) {
      return {
        available: true,
        label: 'Teilweise',
        cssClass: 'warning',
        details: options.details || 'Teilweise eingeschränkt verfügbar.'
      };
    }

    return {
      available: true,
      label: 'Verfügbar',
      cssClass: 'available',
      details: options.details || 'Feature Detection erfolgreich.'
    };
  }

  function isStandaloneMode() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function toYesNo(value) {
    return value ? 'Ja' : 'Nein';
  }

  function formatBytes(bytes) {
    if (!bytes) {
      return '0 B';
    }
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
  }

  function formatMaybeNumber(value) {
    return typeof value === 'number' ? value.toFixed(2) : 'n/a';
  }

  function delay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function setNoticeContent(element, title, lines) {
    element.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = title;
    element.appendChild(strong);
    element.appendChild(document.createElement('br'));
    lines.forEach((line, index) => {
      if (index > 0) {
        element.appendChild(document.createElement('br'));
      }
      element.appendChild(document.createTextNode(line));
    });
  }

  function escapeHTML(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function cryptoRandomId() {
    try {
      const array = new Uint32Array(2);
      crypto.getRandomValues(array);
      return Array.from(array, (value) => value.toString(16)).join('-');
    } catch (error) {
      return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }
  }
})();
