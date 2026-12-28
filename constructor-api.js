window.hismarConstructor = async (action, params) => {
  const token = window.gcheckUser?.token;
  if (!token) throw new Error('Войди в Hismar Check.');
  const url = 'https://script.google.com/macros/s/AKfycbwv9HkAj_gcDPXFLhFtrDUkYKLPBCoY2B5VTrPN-jv9587omzHliM_yRrUc9BOjsG-8Ag/exec';
  const measured = ['builderForm','builderForms','builderRows'].includes(action);
  const started = measured ? performance.now() : 0;
  try {
  const response = await fetch(url,{
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify({...params,action,token})
  });
  if (!response.ok) throw new Error('Сервис конструктора недоступен.');
  const result = await response.json();
  if (!result?.ok) throw new Error(result?.error || 'Сервис не подтвердил запрос.');
  return result;
  } finally {
    if (measured) try { performance.measure('hismar-api-' + action, {start:started,end:performance.now()}); } catch {}
  }
};

window.hismarFormHandoff = (() => {
  const key = 'hismar.working-form.handoff';
  const maxAge = 15000;

  async function sessionFingerprint(token) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function store(form, token) {
    try {
      sessionStorage.removeItem(key);
      if (!token || !form?.live || !form.fields?.length) return;
      const session = await sessionFingerprint(token);
      if (window.gcheckUser?.token !== token) return;
      sessionStorage.setItem(key, JSON.stringify({
        code: form.code,
        title: form.title,
        fields: form.fields,
        live: true,
        session,
        savedAt: Date.now()
      }));
    } catch {
      // Обычная загрузка формы доступна и без sessionStorage.
    }
  }

  async function take(code, token) {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return null;
      sessionStorage.removeItem(key);
      const form = JSON.parse(raw);
      const age = Date.now() - form.savedAt;
      if (!token || form.code !== code || form.live !== true || !Array.isArray(form.fields) ||
          !form.fields.length || !Number.isFinite(age) || age < 0 || age > maxAge) return null;
      return form.session === await sessionFingerprint(token) && window.gcheckUser?.token === token
        ? form : null;
    } catch {
      return null;
    }
  }

  // Новая вкладка из каталога не наследует sessionStorage.
  const schemas = 'hismar.form.schemas';
  function recent(session) {
    const list = JSON.parse(localStorage.getItem(schemas) || '[]');
    return list.filter(item => {
      const age = Date.now() - item.savedAt;
      return item.session === session && age >= 0 && age < 30*60*1000 &&
        item.live === true && Array.isArray(item.fields) && item.fields.length &&
        item.fields.every(field => field.type !== 'selectRange' || Array.isArray(field.ranges));
    });
  }
  async function remember(code, result, token) {
    return rememberBatch([code],result ? [{...result,code}] : [],token,Date.now());
  }
  async function rememberBatch(codes, forms, token, started) {
    try {
      const session = await sessionFingerprint(token);
      if (!token || window.gcheckUser?.token !== token ||
          JSON.parse(localStorage.getItem('gcheck_auth'))?.token !== token) return;
      const current = JSON.parse(localStorage.getItem('gcheck_auth'));
      const allowed = code => current.allowed === '*' ||
        (Array.isArray(current.allowed) && current.allowed.includes(code));
      const list = recent(session).filter(item => allowed(item.code) &&
        (!codes.includes(item.code) || item.savedAt > started));
      const seen = new Set(list.map(item=>item.code));
      const savedAt = Date.now();
      for (const {code,title,fields,live} of forms) {
        if (!codes.includes(code) || !allowed(code) || seen.has(code) ||
            live !== true || !Array.isArray(fields) || !fields.length) continue;
        seen.add(code);
        const clean = fields.map(({col,header,label,type,required,options,ranges}) =>
          ({col,header,label,type,required,options,...(type === 'selectRange' ? {ranges} : {})}));
        list.unshift({code,title,fields:clean,live:true,session,savedAt});
      }
      localStorage.setItem(schemas, JSON.stringify(list.slice(0,200)));
    } catch { /* Нет доступа к хранилищу — используем обычную загрузку. */ }
  }
  async function preview(code, token) {
    const handoff = await take(code,token);
    if (handoff) return handoff;
    try {
      const session = await sessionFingerprint(token);
      if (token && window.gcheckUser?.token === token)
        return recent(session).find(item => item.code === code);
    } catch { return null; }
  }
  const requested = new Set();
  const refreshAge = 5 * 60 * 1000;
  let startedBatch = false;
  async function preload(journals) {
    const token = window.gcheckUser?.token;
    if (!token) return;
    let fresh = new Set();
    try {
      const session = await sessionFingerprint(token);
      if (window.gcheckUser?.token !== token) return;
      fresh = new Set(recent(session).filter(item => Date.now() - item.savedAt < refreshAge).map(item => item.code));
    } catch { /* Missing cache must not prevent a server request. */ }
    if (window.gcheckUser?.token !== token) return;
    const path = new URL('constructor-fill.html',location.href);
    const codes = [];
    let favorites = [];
    try { favorites = JSON.parse(localStorage.getItem('gcheck_favorite_forms') || '[]'); } catch {}
    const favoriteSet = new Set(Array.isArray(favorites) ? favorites : []);
    for (const journal of journals) {
      try {
        const url = new URL(journal.formUrlPrefill || journal.formUrl, location.href);
        const code = url.searchParams.get('id');
        if (url.origin !== path.origin || url.pathname !== path.pathname ||
            !code || code !== journal.id || code.length>100 || requested.has(code) || fresh.has(code)) continue;
        requested.add(code);
        codes.push(code);
      } catch { /* Сторонняя ссылка не участвует в предзагрузке. */ }
    }
    if (!codes.length) {
      if (!startedBatch) window.gcheckFormProfile?.();
      return;
    }
    if (!startedBatch) window.gcheckBatchStarted?.();
    startedBatch = true;
    const priority = codes.filter(code => favoriteSet.has(code));
    const remaining = codes.filter(code => !favoriteSet.has(code));
    // Избранные идут первым небольшим запросом, остальные — обычным пакетом.
    const queues = priority.length ? [priority,remaining] : [remaining];
    try {
      for (const queue of queues) {
        while (queue.length && window.gcheckUser?.token === token) {
          const batch = queue.splice(0,100);
          while (batch.length>1 && JSON.stringify(batch).length>5000) queue.unshift(batch.pop());
          const started = Date.now();
          try {
            const result = await window.hismarConstructor('builderForms',{journals:batch});
            window.gcheckFormProfile?.(result.profile);
            if (Array.isArray(result.forms)) await rememberBatch(batch,result.forms,token,started);
          } catch {
            window.gcheckFormProfile?.();
          }
        }
      }
    } finally {
      for (const code of codes) requested.delete(code);
    }
  }
  return {store, take, preview, remember, preload};
})();
