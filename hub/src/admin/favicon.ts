// タブの目印：2 つの輪が重なる形（別々の端末のエージェントがつながる）。
// 画面の CSP は `img-src data:` を許すので、配るファイルを増やさずに data: で埋め込む

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
  '<rect width="32" height="32" rx="7" fill="#4a55c7"/>' +
  '<g fill="none" stroke-width="3">' +
  '<circle cx="12.5" cy="16" r="6.5" stroke="#fff"/>' +
  '<circle cx="19.5" cy="16" r="6.5" stroke="#b9c0ff"/>' +
  '</g></svg>';

export const FAVICON = `data:image/svg+xml,${encodeURIComponent(SVG)}`;
