window.hismarConstructor = async (action, params) => {
  const token = window.gcheckUser?.token;
  if (!token) throw new Error('Войди в Hismar Check.');
  const url = 'https://script.google.com/macros/s/AKfycbwv9HkAj_gcDPXFLhFtrDUkYKLPBCoY2B5VTrPN-jv9587omzHliM_yRrUc9BOjsG-8Ag/exec';
  const response = await fetch(url,{
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify({...params,action,token})
  });
  if (!response.ok) throw new Error('Сервис конструктора недоступен.');
  const result = await response.json();
  if (!result?.ok) throw new Error(result?.error || 'Сервис не подтвердил запрос.');
  return result;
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
        item.live === true && Array.isArray(item.fields) && item.fields.length;
    });
  }
  async function remember(code, result, token) {
    try {
      const session = await sessionFingerprint(token);
      if (!token || window.gcheckUser?.token !== token ||
          JSON.parse(localStorage.getItem('gcheck_auth'))?.token !== token) return;
      const list = recent(session).filter(item => item.code !== code);
      if (result?.live === true && result.fields?.length) {
        const fields = result.fields.map(({col,header,label,type,required,options}) =>
          ({col,header,label,type,required,options}));
        list.unshift({code,title:result.title,fields,live:true,session,savedAt:Date.now()});
      }
      localStorage.setItem(schemas, JSON.stringify(list.slice(0,12)));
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
  return {store, take, preview, remember};
})();
