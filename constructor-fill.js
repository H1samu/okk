(() => {
  const code = new URLSearchParams(location.search).get('id') || '';
  const form = document.getElementById('pilot-form');
  const controls = document.getElementById('pilot-fields');
  const fields = document.getElementById('generated-fields');
  const submit = document.getElementById('submit-pilot');
  const status = document.getElementById('status');
  const fieldResets = new Map();
  let cards = new Map();
  let renderedFormKey;
  let ready = false;
  let live = false;
  let saving = false;
  let attempt;
  let revision;
  function sameSession() {
    try {
      const current = JSON.parse(localStorage.getItem('gcheck_auth'));
      return current?.token === window.gcheckUser?.token && current?.exp > Date.now();
    } catch { return false; }
  }
  function canWrite() {
    const user = window.gcheckUser;
    return Boolean(user?.token && sameSession() && (user.allowed === '*' || (Array.isArray(user.allowed)&&user.allowed.includes(code))));
  }
  function updateAccess() {
    const allowed = canWrite();
    controls.disabled = !renderedFormKey || !allowed || saving;
    submit.disabled = !ready || !allowed || saving;
    for (const employee of fields.querySelectorAll('[data-employee]')) {
      employee.defaultValue = window.gcheckUser?.name || '';
      employee.value = employee.defaultValue;
    }
    if (ready && !allowed) status.textContent = 'У твоей роли нет доступа к журналу.';
  }
  const photoTypes = ['image/jpeg','image/png','image/webp'];
  const photoLimit = 5*1024*1024;
  function photoControl(field, name) {
    const input = document.createElement('input');
    input.type = 'file';
    input.name = name;
    input.required = field.required;
    input.accept = photoTypes.join(',');
    const preview = document.createElement('img');
    preview.className = 'entry-photo-preview';
    preview.alt = 'Выбранное фото';
    preview.hidden = true;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'entry-photo-remove';
    remove.textContent = 'Убрать фото';
    remove.hidden = true;
    const help = document.createElement('p');
    help.className = 'entry-note';
    help.textContent = 'JPEG, PNG или WebP · до 5 МБ';
    let url;
    function clearPreview() {
      if (url) URL.revokeObjectURL(url);
      url = undefined;
      preview.removeAttribute('src');
      preview.hidden = remove.hidden = true;
    }
    input.addEventListener('change', () => {
      clearPreview();
      input.setCustomValidity('');
      const file = input.files[0];
      if (!file) return;
      remove.hidden = false;
      if (!photoTypes.includes(file.type) || !file.size || file.size>photoLimit) {
        input.setCustomValidity('Выбери JPEG, PNG или WebP до 5 МБ.');
        input.reportValidity();
        return;
      }
      url = URL.createObjectURL(file);
      preview.src = url;
      preview.hidden = false;
    });
    remove.addEventListener('click', () => {
      input.value = '';
      input.setCustomValidity('');
      clearPreview();
      input.focus();
    });
    fieldResets.set(field, () => {
      input.setCustomValidity('');
      clearPreview();
    });
    return window.hismarFormQuestions.control(field.label, field.required, input, help, preview, remove);
  }
  async function entryValues(data) {
    const values = {};
    let totalBytes = 0;
    for (const [name,value] of data) {
      if (typeof value==='string') {
        values[name]=value;
        continue;
      }
      if (!value.name && !value.size) continue;
      if (!photoTypes.includes(value.type) || !value.size || value.size>photoLimit) throw new Error('Проверь формат и размер фото.');
      totalBytes+=value.size;
      if (totalBytes>2*photoLimit) throw new Error('Общий размер фотографий не должен превышать 10 МБ.');
      const encoded = await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result).split(',')[1]);
        reader.onerror=()=>reject(new Error('Не удалось прочитать фото.'));
        reader.readAsDataURL(value);
      });
      values[name]={mime:value.type,data:encoded};
    }
    return values;
  }
  function fieldControl(field) {
    const name = String(field.col);
    if (field.type==='photo') return photoControl(field,name);
    if (field.type==='selectRange') {
      const selector=document.createElement('select');
      selector.name=name+':rangeOption';
      selector.required=field.required;
      selector.add(new Option('Выберите диапазон',''));
      for(const item of field.ranges??[])selector.add(new Option(item.bounds[0]+' … '+item.bounds[1]+' (точность: '+(item.bounds[2]??'1')+')',item.label));
      const input=document.createElement('input');
      input.name=name;
      input.inputMode='decimal';
      input.pattern='[+\\-]?([0-9]+([.,][0-9]+)?|[.,][0-9]+)';
      input.required=field.required;
      input.className='entry-control';
      const label=document.createElement('label');
      label.textContent='Фактическое число';
      label.append(input);
      const status=document.createElement('p');
      status.className='entry-note';
      status.setAttribute('role','status');
      status.style.margin='0';
      function check(){
        selector.required=field.required||Boolean(input.value.trim());
        input.required=field.required||Boolean(selector.value);
        const item=(field.ranges??[]).find(item=>item.label===selector.value);
        status.textContent='';
        if(!item||!input.value.trim())return;
        const value=Number(input.value.trim().replace(',','.'));
        if(!Number.isFinite(value))return;
        if(value<Number(item.bounds[0])||value>Number(item.bounds[1])){
          status.textContent='Вне заданного диапазона. Убедитесь, что указано фактическое значение.';
          status.style.color='#a04b16';
        }else{
          status.textContent='Значение в заданном диапазоне.';
          status.style.color='';
        }
      }
      selector.addEventListener('change',check);
      input.addEventListener('input',check);
      fieldResets.set(field,()=>{selector.required=input.required=field.required;status.textContent='';});
      return window.hismarFormQuestions.control(field.label,field.required,selector,label,status);
    }
    if (field.type==='select') {
      const card = window.hismarFormQuestions.radios({
        label:field.label, required:field.required, name, options:field.options, searchable:true
      });
      if (card.resetChoice) fieldResets.set(field, card.resetChoice);
      return card;
    }
    const control = document.createElement(field.type==='long'?'textarea':'input');
    control.name = name;
    control.required = field.required;
    if (field.type==='number' || field.type==='range') {
      control.inputMode = 'decimal';
      control.pattern = (field.type==='range'?'[+\\-]?':'-?')+'([0-9]+([.,][0-9]+)?|[.,][0-9]+)';
    } else if (field.type==='date') {
      control.type = 'date';
    } else if (field.type==='time' || field.type==='employee') {
      control.readOnly = true;
      control.removeAttribute('name');
      control.required = false;
      if (field.type==='employee') control.dataset.employee = '';
      control.defaultValue = field.type==='time'?'Заполняется при сохранении':window.gcheckUser.name;
    } else {
      control.maxLength = 2000;
    }
    return window.hismarFormQuestions.control(field.label, control.required, control);
  }
  form.addEventListener('reset', () => fieldResets.forEach(reset => reset()));

  function fieldKey(field) {
    return [field.col,field.header,field.label,field.type,field.required === true,field.options || [],field.ranges || []];
  }
  function renderFields(result) {
    const key = JSON.stringify([result.live === true, result.fields.map(fieldKey)]);
    if (key === renderedFormKey) return false;
    // При изменении схемы оставляем ответы только у полностью совпадающих вопросов.
    const next = new Map();
    const nodes = result.fields.map(field => {
      const id = JSON.stringify([result.live === true,fieldKey(field)]);
      const card = cards.get(id) || {field,node:fieldControl(field)};
      next.set(id,card);
      return card.node;
    });
    for (const [id,card] of cards) {
      if (!next.has(id)) {
        fieldResets.get(card.field)?.();
        fieldResets.delete(card.field);
      }
    }
    cards = next;
    fields.replaceChildren(...nodes);
    if (!renderedFormKey) performance.mark('hismar-form-fields-visible');
    renderedFormKey = key;
    return true;
  }

  document.addEventListener('gcheck:user', updateAccess);
  window.addEventListener('storage', event => {
    if ((event.key === 'gcheck_auth' || !event.key) && !sameSession()) {
      ready = false;
      updateAccess();
      status.textContent = 'Вход изменился. Открой форму заново.';
    }
  });

  if (window.gcheckUser) {
    const sessionToken = window.gcheckUser.token;
    let checking = true;
    const verifiedForm = window.initialForm || window.hismarConstructor('builderForm',{journal:code});
    const handoff = window.hismarFormHandoff;
    // Каталог может закончить загрузку уже после открытия новой вкладки.
    function showPreview(snapshot) {
      if (!checking || renderedFormKey || !snapshot || !canWrite()) return;
      document.getElementById('journal-title').textContent = snapshot.title;
      try { renderFields(snapshot); } catch { return; }
      submit.textContent = 'Сохранить запись';
      document.getElementById('entry-destination-text').textContent = 'Рабочий журнал';
      status.textContent = 'Проверяю доступ и актуальность формы…';
      updateAccess();
    }
    function onSchemas(event) {
      if (event.key === 'hismar.form.schemas' && checking && !renderedFormKey)
        handoff?.preview?.(code,sessionToken).then(showPreview);
    }
    window.addEventListener('storage', onSchemas);
    (window.initialFormPreview || (handoff?.preview || handoff?.take)?.(code, sessionToken))?.then(showPreview);
    verifiedForm.then(result=>{
      window.removeEventListener('storage',onSchemas);
      checking = false;
      if (!sameSession() || window.gcheckUser?.token !== sessionToken) throw new Error('Вход изменился. Открой форму заново.');
      document.getElementById('journal-title').textContent = result.title;
      live = result.live === true;
      document.title = result.title + ' — Hismar Check';
      submit.textContent = live ? 'Сохранить запись' : 'Сохранить тестовую запись';
      document.getElementById('entry-destination-text').textContent = live
        ? 'Запись сохраняется в рабочий журнал.'
        : 'Тестовая форма. Записи сохраняются в отдельный лист.';
      const sheetLink = document.getElementById('sheet-link');
      if (result.sheetUrl) sheetLink.href = result.sheetUrl;
      if (live) {
        sheetLink.textContent = 'Открыть таблицу';
        const back = document.getElementById('entry-back');
        back.href = './';
        back.textContent = 'Все журналы';
      }
      sheetLink.hidden = false;
      const hadPreview = Boolean(renderedFormKey);
      const changed = renderFields(result);
      handoff?.remember?.(code,result,sessionToken);
      revision = result.revision;
      ready = true;
      status.textContent = hadPreview && changed ? 'Форма обновилась. Проверь поля перед сохранением.' : '';
      updateAccess();
      if (!submit.disabled) performance.mark('hismar-form-submit-ready');
    }).catch(error=>{
      window.removeEventListener('storage',onSchemas);
      checking = false;
      handoff?.remember?.(code,null,sessionToken);
      ready = false;
      renderedFormKey = undefined;
      fieldResets.forEach(reset => reset());
      fieldResets.clear();
      cards.clear();
      fields.replaceChildren();
      updateAccess();
      status.textContent=error.message;
    });
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (!ready || !canWrite() || saving) return;
    const data=new FormData(form);
    saving=true;
    updateAccess();
    status.textContent='Сохраняю…';
    try {
      const values=await entryValues(data);
      const key=JSON.stringify(values);
      if (attempt?.key!==key) attempt={key,id:crypto.randomUUID()};
      const result=await window.hismarConstructor('builderSubmit',{journal:code,requestId:attempt.id,revision,values});
      form.reset();
      attempt=undefined;
      status.textContent = result.duplicate
        ? (live ? 'Запись уже сохранена.' : 'Тестовая запись уже сохранена.')
        : (live ? 'Запись сохранена.' : 'Тестовая запись сохранена.');
    } catch (error) {
      status.textContent=error.message+' Можно повторить сохранение.';
    } finally {
      saving=false;
      updateAccess();
    }
  });
})();
