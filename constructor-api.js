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
