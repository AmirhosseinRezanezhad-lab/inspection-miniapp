export const repository = 'AmirhosseinRezanezhad-lab/inspection-sync-data';
const endpoint = 'https://api.github.com/repos/' + repository;
export const changeTitle = 'Inspection change ';
export const statePath = '/contents/state.enc';
export const fontPath = '/contents/inspection-font.enc';
export const maxPacket = 8192;
export const mobileTokenPattern = /^github_pat_[A-Za-z0-9_]+$/;

export async function github(token, path = '', options = {}) {
  const { body, accept = 'application/vnd.github+json', etag, method = 'GET' } = options;
  const headers = { Authorization: 'Bearer ' + token, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
  if (body) headers['Content-Type'] = 'application/json';
  if (etag) headers['If-None-Match'] = etag;
  return fetch(endpoint + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000),
  });
}
