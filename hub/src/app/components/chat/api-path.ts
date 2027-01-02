/** 画面の path に対応する、値と操作の口 */
export const apiPath = (page: string): string => `/admin/api${page.slice('/admin'.length)}`;
