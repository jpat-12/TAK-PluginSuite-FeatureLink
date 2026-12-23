// Looks for a newer WebTAK version in the latest FeatureLink release on GitHub. One release holds every
// app, and its notes name each app's own version, such as `webtak 2.12.14`. The request holds nothing
// about the user. CloudTAK's twin is updateCheck.ts.
const REPO = 'jpat-12/TAK-PluginSuite-FeatureLink';

/** WebTAK's version in GitHub's answer, or null if it is not newer than `have`. */
export function newerVersion(release, have) {
  const found = release.match(/`webtak (\d+\.\d+\.\d+)`/)?.[1];
  return found && found.localeCompare(have, 'en', { numeric: true }) > 0 ? found : null;
}

async function ask(installed) {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { signal: AbortSignal.timeout(15000) });
    const newer = response.ok ? newerVersion(await response.text(), installed) : null;
    return newer && { newer, installed, url: `https://github.com/${REPO}/releases/latest` };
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
