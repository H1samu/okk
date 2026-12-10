(() => {
  const sourceModeKey = 'hismar.journalCatalogSource';
  const cacheKey = 'hismar.journalCatalog.master.v1';
  const cacheLifetime = 2 * 60 * 1000;
  const masterId = '1feY2Xrx9IU0Jm62sR15js-7_CVtt4j9Me-z7aAK-ams';
  const ranges = ["'Лист1'!A1:Q", "'Кулинария'!A1:Q"];
  const viewHeaders = ['viewer', 'sheetViews', 'view', 'filterByMonth', 'wrapTrailingColumns'];
  const viewers = new Set([
    'journal.html', 'temperature.html', 'cleaning.html', 'cleaning03.html',
    'cleaning04.html', 'culinary_journal.html', 'incoming.html'
  ]);
  const apiKey = 'AIzaSyCrXcA6Rzohxe0bWBD3W8veWLprb47m2lY';
  const requiredHeaders = [
    'id', 'name', 'tags', 'sheetId', 'sheetName', 'sheetUrl',
    'formUrlView', 'formUrlEdit', 'qrDriveId', 'formUrlPrefill',
    'formUrlPrefillQR', 'fillFrequency'
  ];
  let catalogRequest;

  const mode = new URLSearchParams(location.search).get('catalog');
  let useMaster = mode !== 'json';
  try {
    if (mode === 'master' || mode === 'json') sessionStorage.setItem(sourceModeKey, mode);
    useMaster = sessionStorage.getItem(sourceModeKey) !== 'json';
  } catch {
    // The explicit URL still works when browser storage is disabled.
  }

  function cell(value) {
    const text = String(value ?? '').trim();
    return /^[-–—]+$/.test(text) ? '' : text;
  }

  function driveId(value) {
    return value.match(/(?:\/d\/|[?&#]id=)([-\w]+)/)?.[1] ?? value;
  }

  function readViewSettings(data) {
    const settings = {};
    if (data.viewer) {
      if (!viewers.has(data.viewer)) throw new Error('Некорректный viewer: ' + data.id);
      settings.viewer = data.viewer;
    }
    if (data.sheetViews) {
      let views;
      try {
        views = JSON.parse(data.sheetViews);
      } catch {
        throw new Error('Некорректный sheetViews: ' + data.id);
      }
      if (!Array.isArray(views) || views.some(view => !view
        || typeof view.label !== 'string' || !view.label.trim()
        || typeof view.sheetName !== 'string' || !view.sheetName.trim()
        || !Number.isInteger(view.gid) || view.gid < 0)) {
        throw new Error('Некорректный sheetViews: ' + data.id);
      }
      settings.sheetViews = views;
    }
    if (data.view) {
      if (!['table', 'grid'].includes(data.view)) throw new Error('Некорректный view: ' + data.id);
      settings.view = data.view;
    }
    if (data.filterByMonth) {
      const flag = data.filterByMonth.toLowerCase();
      if (!['true', 'false'].includes(flag)) throw new Error('Некорректный filterByMonth: ' + data.id);
      settings.filterByMonth = flag === 'true';
    }
    if (data.wrapTrailingColumns) {
      const count = Number(data.wrapTrailingColumns);
      if (!Number.isInteger(count) || count < 0) throw new Error('Некорректный wrapTrailingColumns: ' + data.id);
      settings.wrapTrailingColumns = count;
    }
    return settings;
  }

  function normalizeCatalog(payload) {
    if (payload.valueRanges?.length !== ranges.length) {
      throw new Error('В мастер-таблице не найдены оба листа каталога');
    }
    const rowsById = new Map();
    for (const [index, range] of payload.valueRanges.entries()) {
      const [header, ...rows] = range.values ?? [];
      const required = index === 1 ? [...requiredHeaders, ...viewHeaders] : requiredHeaders;
      if (required.some(name => !header?.includes(name))) {
        throw new Error('Не хватает колонок каталога: ' + ranges[index]);
      }
      for (const row of rows) {
        const data = Object.fromEntries(header.map((name, i) => [name, cell(row[i])]));
        if (!data.id) continue;
        if (!data.name || rowsById.has(data.id)) {
          throw new Error('Некорректная запись каталога: ' + data.id);
        }
        rowsById.set(data.id, {
          id: data.id,
          name: data.name,
          tags: data.tags.split(',').map(cell).filter(Boolean),
          sheetId: data.sheetId,
          sheetName: data.sheetName,
          sheetUrl: data.sheetUrl,
          formUrl: data.formUrlView,
          formUrlEdit: data.formUrlEdit,
          qrDriveId: driveId(data.qrDriveId),
          formUrlPrefill: data.formUrlPrefill,
          qrPrefillDriveId: driveId(data.formUrlPrefillQR),
          fillFrequency: data.fillFrequency,
          ...readViewSettings(data)
        });
      }
    }
    if (!rowsById.size) throw new Error('Каталог мастер-таблицы пуст');
    return [...rowsById.values()];
  }

  async function fetchJson(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  function readMasterCache() {
    try {
      const entry = JSON.parse(sessionStorage.getItem(cacheKey));
      if (entry?.expiresAt > Date.now() && Array.isArray(entry.journals) && entry.journals.length) {
        return entry.journals;
      }
    } catch {
      // The catalog can still be fetched with browser storage disabled.
    }
    return null;
  }

  function cacheMaster(journals) {
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({journals, expiresAt: Date.now() + cacheLifetime}));
    } catch {
      // A full or disabled browser cache does not affect the current request.
    }
  }

  async function readMaster(options) {
    const cached = options?.cache === 'no-cache' ? null : readMasterCache();
    if (cached) return cached;
    const query = new URLSearchParams({key: apiKey, valueRenderOption: 'UNFORMATTED_VALUE'});
    for (const range of ranges) query.append('ranges', range);
    const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + masterId + '/values:batchGet?' + query;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const journals = normalizeCatalog(await fetchJson(url, {...options, signal: controller.signal}));
      cacheMaster(journals);
      return journals;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function loadCatalog(options) {
    if (useMaster) {
      try {
        const journals = await readMaster(options);
        document.documentElement.dataset.journalCatalogSource = 'master';
        return journals;
      } catch (error) {
        console.warn('Каталог мастер-таблицы недоступен. Используется резервный каталог.', error.message);
      }
    }
    const journals = await fetchJson('journals.json', options);
    document.documentElement.dataset.journalCatalogSource = useMaster ? 'json-fallback' : 'json';
    return journals;
  }

  window.loadJournalCatalog = options => {
    if (options?.cache === 'no-cache' || !catalogRequest) {
      catalogRequest = loadCatalog(options).catch(error => {
        catalogRequest = undefined;
        throw error;
      });
    }
    return catalogRequest;
  };
})();
