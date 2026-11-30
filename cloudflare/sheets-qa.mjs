const qaSpreadsheet = '14OzIxR6KLIR9CVuo_jv87xBODm8F7iW7lmEGeqS_-Ss';
// Inject a short-lived federated token server-side for the isolated integration run.
export function createQaSheets(accessToken, tab, fetcher = fetch) {
  if (!/^Worker QA [0-9]+-[0-9]+$/.test(tab ?? '')) throw new Error('Invalid QA sheet tab');
  async function request(url, options = {}) {
    if (!accessToken) throw new Error('Missing QA Sheets access token');
    const response = await fetcher(url, {
      ...options,
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    });
    if (!response.ok) throw new Error('Google Sheets request failed: ' + response.status);
    return response.json();
  }

  return {
    // The caller must reserve this row durably with its request ID before writing.
    async writeAndVerify(row, values) {
      if (!Number.isSafeInteger(row) || row < 2 || values.length !== 6) {
        throw new Error('Invalid QA row');
      }
      const range = encodeURIComponent("'" + tab + "'!A" + row + ':F' + row);
      const endpoint = 'https://sheets.googleapis.com/v4/spreadsheets/' + qaSpreadsheet + '/values/' + range;
      await request(endpoint + '?valueInputOption=RAW', {
        method: 'PUT',
        body: JSON.stringify({ values: [values] }),
      });
      const actual = await request(endpoint + '?valueRenderOption=UNFORMATTED_VALUE');
      if (JSON.stringify(actual.values) !== JSON.stringify([values])) {
        throw new Error('QA row readback mismatch');
      }
    },
  };
}
