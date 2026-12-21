(() => {
  const panel = document.getElementById('constructor-panel');
  if (!panel) return;

  const listing = document.getElementById('master-list-panel');
  const catalogueTab = document.getElementById('master-tab-list');
  const constructorTab = document.getElementById('master-tab-constructor');
  const select = document.getElementById('constructor-journal');
  const frame = document.getElementById('constructor-editor');
  const status = document.getElementById('constructor-status');
  const save = document.getElementById('constructor-save');
  const preview = document.getElementById('constructor-preview');
  const share = document.getElementById('constructor-share');
  const activate = document.getElementById('constructor-activate');
  let currentPublished=false;
  let previewForm;
  const newButton = document.getElementById('constructor-new');
  const cancelNew = document.getElementById('constructor-cancel-new');
  const meta = document.getElementById('constructor-create-meta');
  const typeSelect = document.getElementById('constructor-type');
  const codeInput = document.getElementById('constructor-code');
  const nameInput = document.getElementById('constructor-name');
  const tagsInput = document.getElementById('constructor-tags');
  let types = [];
  let creating = false;
  let createAttempt;
  let initialCode = new URLSearchParams(location.search).get('journal');
  let loadId = 0;
  let loadedCode = '';
  let didLoad = false;
  let editorRequest;
  let resize;

  function openEditor() {
    if (editorRequest) return editorRequest;
    editorRequest = new Promise((resolve,reject) => {
      frame.addEventListener('load',()=>{
        const editor = frame.contentWindow.hismarDraftEditor;
        if (!editor) {
          reject(new Error('Редактор не загрузился. Обнови страницу.'));
          return;
        }
        const body = frame.contentDocument.querySelector('main');
        const fit = () => {
          if (panel.hidden) return;
          const height = Math.ceil(body.getBoundingClientRect().height + 4) + 'px';
          if (frame.style.height !== height) frame.style.height = height;
        };
        resize = fit;
        new ResizeObserver(fit).observe(body);
        fit();
        resolve(editor);
      },{once:true});
      frame.src = 'constructor-editor.html';
    });
    return editorRequest;
  }

  function show(constructor) {
    panel.hidden = !constructor;
    listing.hidden = constructor;
    catalogueTab.setAttribute('aria-pressed',String(!constructor));
    constructorTab.setAttribute('aria-pressed',String(constructor));
    if (constructor) {
      openEditor().catch(error=>{status.textContent=error.message;});
      resize?.();
      if (!didLoad) loadChoices();
    }
  }

  async function loadChoices(preferred = '') {
    didLoad = true;
    status.textContent = 'Загружаю каталог…';
    try {
      const result = await window.hismarConstructor('builderTypes',initialCode ? {journal:initialCode} : {});
      types = result.types;
      typeSelect.replaceChildren(...types.map(type=>new Option(type.name,type.prefix)));
      select.replaceChildren(new Option('Черновик без привязки',''),...result.journals.map(journal=>new Option(journal.name,journal.id)));
      select.disabled = creating || !result.journals.length;
      newButton.disabled = creating || !types.length;
      if(preferred || initialCode) {
        select.value = preferred || initialCode;
        initialCode = null;
      }
      status.textContent = result.journals.length ? '' : 'Можно создать первый документ.';
      if(select.value && !preferred) {
        if (result.inspectError) status.textContent=result.inspectError;
        else await inspect(result.selected);
      }
    } catch (error) {
      status.textContent = 'Не удалось загрузить настройки конструктора. ' + error.message;
      didLoad = false;
    }
  }

  function setCreateDefaults() {
    const type = types.find(item=>item.prefix===typeSelect.value);
    if(!type) return;
    codeInput.value = type.nextCode;
    tagsInput.value = type.defaultTag || '';
    updateCreateTitle();
  }

  function creationTitle() {
    return [codeInput.value.trim(),nameInput.value.trim()].filter(Boolean).join(' ');
  }

  function updateCreateTitle() {
    frame.contentWindow?.hismarDraftEditor?.setCreationTitle(creationTitle());
  }

  function createMode(active) {
    creating = active;
    meta.hidden = cancelNew.hidden = !active;
    newButton.disabled = active || !types.length;
    select.disabled = active || select.options.length<2;
    save.textContent = active ? 'Создать документ и таблицу' : 'Сохранить настройки журнала';
  }

  async function startNew() {
    ++loadId;
    loadedCode = '';
    select.value = '';
    createAttempt = undefined;
    preview.hidden = share.hidden = activate.hidden = true;
    save.disabled = true;
    createMode(true);
    nameInput.value = '';
    setCreateDefaults();
    try {
      const editor = await openEditor();
      editor.startNewDocument(creationTitle());
      frame.inert = false;
      save.disabled = false;
      status.textContent = 'Настрой поля документа и нажми «Создать документ и таблицу».';
      nameInput.focus();
    } catch(error) { status.textContent=error.message; }
  }

  async function cancelCreation() {
    createMode(false);
    createAttempt = undefined;
    save.disabled = true;
    frame.inert = false;
    preview.hidden = share.hidden = activate.hidden = true;
    (await openEditor()).useMasterJournal(null);
    status.textContent = '';
  }

  async function createDocument() {
    if(!meta.reportValidity()) return;
    try {
      const editor = await openEditor();
      const fields = editor.getNewFields();
      const params = {production:true,journal:codeInput.value.trim(),prefix:typeSelect.value,title:nameInput.value.trim(),tags:tagsInput.value.split(',').map(tag=>tag.trim()).filter(Boolean),fields,defaults:editor.getDefaults(fields)};
      const key = JSON.stringify(params);
      if(createAttempt?.key!==key) createAttempt={key,id:crypto.randomUUID()};
      save.disabled = cancelNew.disabled = frame.inert = true;
      for(const input of meta.querySelectorAll('input,select')) input.disabled=true;
      status.textContent='Создаю папку, таблицу, запись в реестре и права…';
      const sessionToken = window.gcheckUser?.token;
      const result=await window.hismarConstructor('builderCreate',{...params,requestId:createAttempt.id});
      createMode(false);
      createAttempt=undefined;
      loadedCode=result.code;
      editor.useMasterJournal(result);
      select.add(new Option(result.title,result.code));
      select.value=result.code;
      await loadChoices(result.code);
      currentPublished=true;
      setPreview(result.code,true,result,sessionToken);
      save.disabled=false;
      status.textContent='Документ создан. Можно открыть рабочую форму или скачать QR-код.';
      window.refreshMasterCatalog?.();
    } catch(error) {
      status.textContent=error.message;
    } finally {
      save.disabled = cancelNew.disabled = frame.inert = false;
      for(const input of meta.querySelectorAll('input,select')) input.disabled=false;
    }
  }

  function setPreview(code, live, form, sessionToken) {
    const url = new URL('constructor-fill.html', location.href);
    url.searchParams.set('id', code);
    preview.href = url.href;
    preview.textContent = live ? 'Открыть рабочую форму' : 'Открыть форму с записью в тестовую таблицу';
    preview.hidden=false;
    share.hidden=!live;
    activate.hidden=currentPublished;
    previewForm = live && form?.fields?.length
      ? {form:{code,live,title:form.title || select.selectedOptions[0]?.text || code,fields:form.fields},sessionToken}
      : null;
  }

  async function inspect(selected) {
    const request = ++loadId;
    const code = select.value;
    loadedCode = '';
    save.disabled = true;
    preview.hidden = share.hidden = activate.hidden = true;
    currentPublished=false;
    frame.inert = true;
    status.textContent = code ? 'Читаю заголовки таблицы…' : '';
    try {
      const sessionToken = window.gcheckUser?.token;
      const [editor,journal] = await Promise.all([
        openEditor(),
        selected?.code === code ? selected : code ? window.hismarConstructor('builderInspect',{journal:code}) : null
      ]);
      if (request!==loadId) return;
      editor.useMasterJournal(journal);
      currentPublished=journal?.published===true;
      loadedCode = code;
      save.disabled = !code;
      if (journal?.fields.length) setPreview(code, journal.live,journal,sessionToken);
      status.textContent = !journal ? '' : journal.fields.length
        ? (journal.live ? 'Рабочая таблица подключена. Записи из сохранённой формы попадут в неё.' : 'Загружены сохранённые настройки.')
        : 'Проверь поля и их соответствие колонкам.';
    } catch (error) {
      if (request!==loadId) return;
      status.textContent = error.message;
      frame.contentWindow?.hismarDraftEditor?.useMasterJournal(null);
    } finally {
      if (request===loadId) frame.inert = false;
    }
  }

  save.addEventListener('click',async ()=>{
    if (save.disabled) return;
    if (creating) { await createDocument(); return; }
    if (select.value!==loadedCode) return;
    let fields,defaults;
    try {
      const editor=await openEditor();
      fields = editor.getMasterFields();
      defaults = editor.getDefaults(fields);
    } catch(error) {
      status.textContent = error.message;
      return;
    }
    save.disabled = select.disabled = frame.inert = true;
    status.textContent = 'Сохраняю настройки…';
    try {
      const sessionToken = window.gcheckUser?.token;
      const result = await window.hismarConstructor('builderSave',{journal:loadedCode,fields,defaults});
      (await openEditor()).applySavedFields?.({...result,code:loadedCode});
      setPreview(loadedCode, result.live,result,sessionToken);
      status.textContent = result.live
        ? 'Настройки сохранены. Можно открыть рабочую форму.'
        : 'Настройки сохранены. Можно открыть форму с записью в тестовую таблицу.';
    } catch(error) {
      status.textContent = error.message;
    } finally {
      save.disabled = select.disabled = frame.inert = false;
    }
  });
  activate.addEventListener('click',async()=>{
    if(activate.hidden||activate.disabled||creating||!loadedCode||select.value!==loadedCode)return;
    const code=loadedCode;
    if(!window.confirm('Подключить сохранённую форму '+code+' к рабочей таблице и заменить ссылку «Заполнить» в каталоге? Google Forms и старые записи будут сохранены. Проверь, что настройки формы сохранены, а прежнее автозаполнение выключено.'))return;
    activate.disabled=save.disabled=select.disabled=frame.inert=true;
    status.textContent='Проверяю соответствие колонок и подключаю рабочую форму…';
    try {
      const result=await window.hismarConstructor('builderActivate',{journal:code});
      const refresh=Promise.resolve().then(()=>window.refreshMasterCatalog?.()).catch(()=>false);
      await inspect(result.fields ? result : null);
      if (loadedCode===code) status.textContent='Рабочая форма подключена. Обновляю каталог…';
      const generation=loadId;
      refresh.then(ok=>{
        if (generation!==loadId || loadedCode!==code || status.textContent!=='Рабочая форма подключена. Обновляю каталог…') return;
        status.textContent=ok===false || document.documentElement.dataset.journalCatalogSource==='master-cache'
        ? 'Рабочая форма подключена. Обнови каталог после восстановления связи.'
        : 'Рабочая форма подключена. Ссылка в каталоге обновлена.';
      });
    }catch(error){status.textContent=error.message;}
    finally{activate.disabled=select.disabled=frame.inert=false;save.disabled=!loadedCode;}
  });
  preview.addEventListener('click', async event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || preview.hidden || previewForm?.form.code !== loadedCode ||
        previewForm.sessionToken !== window.gcheckUser?.token || !window.hismarFormHandoff) return;
    const url = preview.href;
    const {form, sessionToken} = previewForm;
    event.preventDefault();
    await window.hismarFormHandoff.store(form, sessionToken);
    location.assign(url);
  });
  share.addEventListener('click', () => {
    if (share.hidden || loadedCode !== select.value) return;
    window.hismarShareForm({
      url:preview.href, code:loadedCode, title:select.selectedOptions[0].text
    });
  });
  newButton.addEventListener('click',startNew);
  cancelNew.addEventListener('click',()=>cancelCreation().catch(error=>{status.textContent=error.message;}));
  typeSelect.addEventListener('change',setCreateDefaults);
  codeInput.addEventListener('input',updateCreateTitle);
  nameInput.addEventListener('input',updateCreateTitle);
  meta.addEventListener('submit',event=>{event.preventDefault();if(creating&&!save.disabled) createDocument();});
  select.addEventListener('change',()=>inspect());
  catalogueTab.addEventListener('click',()=>show(false));
  constructorTab.addEventListener('click',()=>show(true));
  if (location.hash==='#constructor' || new URLSearchParams(location.search).get('tab')==='constructor') show(true);
})();
