window.sgiData = (() => {
  const apiKey = 'AIzaSyCrXcA6Rzohxe0bWBD3W8veWLprb47m2lY';
  const sheetId = '1hj5v7Gcz5usvdb40QyDJSnpUNtxnjfiw35ISt-g-cSU';
  const sheetName = 'Ответы на форму (1)';
  const sheetUrl = 'https://docs.google.com/spreadsheets/d/1hj5v7Gcz5usvdb40QyDJSnpUNtxnjfiw35ISt-g-cSU/edit?gid=1339045562#gid=1339045562';

  async function loadValues(columns = '') {
    const range = encodeURIComponent(columns ? `'${sheetName}'!${columns}` : sheetName);
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?key=${apiKey}`);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    return data.values || [];
  }

  return { sheetUrl, loadValues };
})();
