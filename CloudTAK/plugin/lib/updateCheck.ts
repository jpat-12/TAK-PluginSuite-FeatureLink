// Looks for a newer release of the CloudTAK plugin on GitHub (VERSIONING.md section 4). Each app has
// its own release tags, `cloudtak-v2.12.14`. The request holds nothing about the user.

// Must equal versions/cloudtak. Written here because install.sh leaves package.json out of CloudTAK.
const VERSION = '2.12.14';
const REPO = 'jpat-12/TAK-PluginSuite-FeatureLink';
const APP = 'cloudtak';

export interface Update { newer: string; installed: string; url: string }

/** The highest released version in GitHub's answer, or null if none is newer than `have`. */
export function newestVersion(tags: string, have: string): string | null {
    let best = have;
    for (const [, found = ''] of tags.matchAll(new RegExp(`"refs/tags/${APP}-v(\\d+\\.\\d+\\.\\d+)"`, 'g'))) {
        if (found.localeCompare(best, 'en', { numeric: true }) > 0) best = found;
    }
    return best === have ? null : best;
}

async function ask(): Promise<Update | null> {
    try {
        const res = await fetch(`https://api.github.com/repos/${REPO}/git/matching-refs/tags/${APP}-v`, {
            signal: AbortSignal.timeout(15_000),
        });
        const newer = res.ok ? newestVersion(await res.text(), VERSION) : null;
        return newer ? { newer, installed: VERSION, url: `https://github.com/${REPO}/releases/tag/${APP}-v${newer}` } : null;
    } catch {
        return null;
    }
}

let answer: Promise<Update | null> | undefined;

/** Asks GitHub once per page load. Null when up to date, offline, or blocked by CloudTAK's CSP. */
export function checkForUpdate(): Promise<Update | null> {
    return answer ??= ask();
}
