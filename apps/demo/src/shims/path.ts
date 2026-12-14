/** node:path แบบ posix อย่างง่าย */
function normalize(p: string) {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return (p.startsWith('/') ? '/' : '') + out.join('/');
}
export const sep = '/';
export const join = (...parts: string[]) => normalize(parts.filter(Boolean).join('/'));
export const resolve = (...parts: string[]) => {
  let p = '';
  for (const part of parts) p = part.startsWith('/') ? part : `${p}/${part}`;
  return normalize(p.startsWith('/') ? p : '/' + p);
};
export const basename = (p: string, ext?: string) => {
  const b = p.split('/').filter(Boolean).pop() ?? '';
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
};
export const dirname = (p: string) => normalize(p.split('/').slice(0, -1).join('/') || '/');
export const extname = (p: string) => {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
};
export const relative = (from: string, to: string) => (to.startsWith(from) ? to.slice(from.length).replace(/^\//, '') : to);
export default { sep, join, resolve, basename, dirname, extname, relative };
