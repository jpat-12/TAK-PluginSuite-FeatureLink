// Looks for a newer WebTAK release on GitHub. Each FeatureLink app has its own release tags, such as
// `webtak-v2.12.14`. The request holds nothing about the user. CloudTAK's twin is updateCheck.ts.
const REPO = 'jpat-12/TAK-PluginSuite-FeatureLink';

/** The highest released version in GitHub's answer, or null if none is newer than `have`. */
export function newestVersion(tags, have) {
  let best = have;
  for (const [, found] of tags.matchAll(/"refs\/tags\/webtak-v(\d+\.\d+\.\d+)"/g)) {
    if (found.localeCompare(best, 'en', { numeric: true }) > 0) best = found;
  }
  return best === have ? null : best;
}

async function ask(installed) {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/git/matching-refs/tags/webtak-v`, { signal: AbortSignal.timeout(15000) });
    const newer = response.ok ? newestVersion(await response.text(), installed) : null;
    return newer && { newer, installed, url: `https://github.com/${REPO}/releases/tag/webtak-v${newer}` };
  } catch {
    return null;
  }
}

let answer;
/** Asks once per page load. Null when up to date, offline or blocked. */
export function checkForUpdate(installed) {
  answer ??= ask(installed);
  return answer;
}
