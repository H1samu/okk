(() => {
  const masterId = '1feY2Xrx9IU0Jm62sR15js-7_CVtt4j9Me-z7aAK-ams';
  const baseSheets = ['Лист1','Кулинария'];
  const registry = 'Типы документов';
  const rangeFor = name => "'" + name.replace(/'/g, "''") + "'!A1:Q";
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
  const storageKey = 'hismar.catalog.master.v2:' + masterId;
  const freshMs = 60000;
  const staleMs = 300000;
  let memory = null;
  let inflight = null;

  function cachedCatalog() {
    if (memory) return memory;
    try {
      const saved=JSON.parse(localStorage.getItem(storageKey)||sessionStorage.getItem(storageKey)||'null');
      if (saved && Number.isFinite(saved.at) && Array.isArray(saved.data) && saved.data.length && saved.data.every(j=>j&&typeof j.id==='string'&&typeof j.name==='string') && Array.isArray(saved.extra) && saved.extra.every(n=>typeof n==='string')) memory=saved;
    } catch {}
    if(!memory)try{
      const old=JSON.parse(localStorage.getItem('hismar.journalCatalog.master.v1')||sessionStorage.getItem('hismar.journalCatalog.master.v1')||'null');
      if(old&&Number.isFinite(old.expiresAt)&&Array.isArray(old.journals)&&old.journals.length)memory={data:old.journals,extra:[],at:old.expiresAt-120000};
    }catch{}
    return memory;
  }

  function remember(data,extra) {
    memory={data,extra,at:Date.now()};
    try {localStorage.setItem(storageKey,JSON.stringify(memory));} catch {try{sessionStorage.setItem(storageKey,JSON.stringify(memory));}catch{}}
    document.documentElement.dataset.journalCatalogSource='master';
    return data;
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

  function normalizeCatalog(payload, ranges) {
    if (payload.valueRanges?.length !== ranges.length || payload.valueRanges.some(range=>!range)) {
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
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const response=await fetch(url,{...options,signal:controller.signal});
      if(!response.ok){const error=new Error('HTTP '+response.status);error.status=response.status;throw error;}
      return await response.json();
    }finally{clearTimeout(timer);}
  }

  function batchUrl(sheets) {
    const query = new URLSearchParams({key: apiKey, valueRenderOption:'UNFORMATTED_VALUE'});
    for (const name of sheets) query.append('ranges',rangeFor(name));
    return 'https://sheets.googleapis.com/v4/spreadsheets/' + masterId + '/values:batchGet?' + query;
  }

  async function readMaster(options,known=[]) {
    const base=[...baseSheets,registry];
    let requested=[...base,...[...new Set(known)].filter(name=>!base.includes(name))];
    let initial;
    try {initial=await fetchJson(batchUrl(requested),options);}
    catch(error) {
      // Ранее существовавший дополнительный лист могли удалить или переименовать.
      if(requested.length===base.length || error.status!==400)throw error;
      requested=base;
      initial=await fetchJson(batchUrl(requested),options);
    }
    const registryValues = initial.valueRanges?.[baseSheets.length]?.values ?? [];
    const header = registryValues[0] || [];
    const column = header.indexOf('Лист реестра');
    if(column<0) throw new Error('Не найден лист настроек типов документов.');
    const additional = [...new Set(registryValues.slice(1).map(row=>String(row[column]||'').trim()).filter(name=>name&&!base.includes(name)))];
    const received=new Map(requested.map((name,i)=>[name,initial.valueRanges?.[i]]));
    const missing=additional.filter(name=>!received.has(name));
    if(missing.length) {
      const metaUrl = 'https://sheets.googleapis.com/v4/spreadsheets/' + masterId + '?fields=sheets(properties(title))&key=' + encodeURIComponent(apiKey);
      const metadata = await fetchJson(metaUrl,options);
      const existing = new Set((metadata.sheets||[]).map(sheet=>sheet.properties.title));
      const present = missing.filter(name=>existing.has(name));
      if(present.length) {
        const extra = await fetchJson(batchUrl(present),options);
        present.forEach((name,i)=>received.set(name,extra.valueRanges?.[i]));
      }
    }
    const actual=additional.filter(name=>received.has(name)&&received.get(name));
    const names=[...baseSheets,...actual];
    const valueRanges=names.map(name=>received.get(name));
    const data=normalizeCatalog({valueRanges},names.map(rangeFor));
    return remember(data,actual);
  }

  function refresh(options,notify=false){
    if(inflight)return inflight;
    const prev=cachedCatalog();
    inflight=readMaster(options,prev?.extra||[]).then(data=>{
      if(notify&&JSON.stringify(prev?.data)!==JSON.stringify(data))document.dispatchEvent(new CustomEvent('hismar:catalog-updated',{detail:data}));
      return data;
    }).catch(error=>{
      if(!prev)throw error;
      document.documentElement.dataset.journalCatalogSource='master-cache';
      if(notify)document.dispatchEvent(new CustomEvent('hismar:catalog-updated',{detail:prev.data}));
      console.warn('Мастер-таблица недоступна. Показана последняя загруженная версия каталога.',error.message);
      return prev.data;
    }).finally(()=>{inflight=null;});
    return inflight;
  }

  // Только подсказка для параллельного запуска авторизованного запроса.
  // Не является источником для отображения или выбора листа.
  window.peekJournalCatalog = () => {
    const saved = cachedCatalog();
    const age = Date.now() - (saved?.at ?? 0);
    return saved && age >= 0 && age < staleMs ? saved.data : [];
  };

  window.loadJournalCatalog = (options={}) => {
    const {staleWhileRevalidate=false,...fetchOptions}=options;
    const previous=cachedCatalog();
    const force=fetchOptions.cache==='no-cache';
    if(force&&inflight)return inflight.catch(()=>{}).then(()=>refresh(fetchOptions));
    if(!force&&previous){
      const age=Date.now()-previous.at;
      document.documentElement.dataset.journalCatalogSource='master';
      if(age>=0&&age<freshMs)return Promise.resolve(previous.data);
      if(staleWhileRevalidate&&age>=0&&age<staleMs){
        refresh(fetchOptions,true).catch(()=>{});
        return Promise.resolve(previous.data);
      }
    }
    return refresh(fetchOptions);
  };
})();
