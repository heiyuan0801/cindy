const repo = 'heiyuan0801/cindy';
export const openMoReleasePage = 'https://github.com/' + repo + '/releases';
const api = 'https://api.github.com/repos/' + repo + '/releases?per_page=30';
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export interface OpenMoMobileRelease {
  version: string;
  page: string;
  available: boolean;
}

function parts(version: string) {
  if (!versionPattern.test(version)) throw new Error('Invalid mobile version');
  return version.split('.').map(Number);
}

function newer(a: string, b: string) {
  const left = parts(a);
  const right = parts(b);
  for (let k = 0; k < 3; k++) {
    if (left[k] !== right[k]) return left[k]! > right[k]!;
  }
  return false;
}

export function selectOpenMoRelease(rows: unknown, platform: string, current: string): OpenMoMobileRelease | null {
  if (!Array.isArray(rows) || (platform !== 'android' && platform !== 'ios')) return null;
  let best: OpenMoMobileRelease | null = null;
  for (const row of rows) {
    if (row?.draft !== false || row.prerelease !== false || typeof row.tag_name !== 'string' || !Array.isArray(row.assets)) continue;
    const tag = row.tag_name;
    const prefix = platform === 'ios' && tag.startsWith('openmo-ios-v') ? 'openmo-ios-v' : 'openmo-mobile-v';
    if (!tag.startsWith(prefix)) continue;
    const version = tag.slice(prefix.length);
    if (!versionPattern.test(version) || (best && !newer(version, best.version))) continue;
    const expected = 'OpenMo-' + version + (platform === 'ios' ? '-ios-release.ipa' : '-android-release.apk');
    const asset = row.assets.find((entry: { name?: string } | null) => entry?.name === expected);
    if (asset?.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
        asset.browser_download_url !== openMoReleasePage + '/download/' + tag + '/' + expected) continue;
    best = { version, available: newer(version, current), page: openMoReleasePage + '/tag/' + tag };
  }
  return best;
}

export async function checkOpenMoRelease(platform: string, current: string, controller: AbortController) {
  parts(current);
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    for (let page = 1; page <= 3; page++) {
      const url = api + '&page=' + page;
      const response = await fetch(url, {
        credentials: 'omit', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' },
      });
      if (!response.ok || response.redirected || (response.url && response.url !== url)) break;
      const rows: unknown = await response.json();
      if (!Array.isArray(rows) || controller.signal.aborted) break;
      const found = selectOpenMoRelease(rows, platform, current);
      if (found) return found;
      if (rows.length < 30) break;
    }
    throw new Error('No verified mobile release metadata');
  } finally {
    clearTimeout(timeout);
  }
}
