// Looks for a newer version of the CloudTAK plugin in the latest FeatureLink release on GitHub
// (VERSIONING.md section 4). The release notes list every app, so a release that did not change this
// plugin says nothing here. The request holds nothing about the user.

// Must equal versions/cloudtak. Written here because install.sh leaves package.json out of CloudTAK.
const VERSION = '2.12.14';
const REPO = 'jpat-12/TAK-PluginSuite-FeatureLink';
const APP = 'cloudtak';

export interface Update { newer: string; installed: string; url: string }

/** This plugin's version in GitHub's answer, or null if it is not newer than `have`. */
export function newestVersion(release: string, have: string): string | null {
    let best = have;
    for (const [, found = ''] of release.matchAll(new RegExp(`\`${APP} (\\d+\\.\\d+\\.\\d+)\``, 'g'))) {
        if (found.localeCompare(best, 'en', { numeric: true }) > 0) best = found;
    }
    return best === have ? null : best;
}

async function ask(): Promise<Update | null> {
    try {
        const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
            signal: AbortSignal.timeout(15_000),
        });
        const newer = res.ok ? newestVersion(await res.text(), VERSION) : null;
        return newer ? { newer, installed: VERSION, url: `https://github.com/${REPO}/releases/latest` } : null;
    } catch {
        return null;
    }
}

let answer: Promise<Update | null> | undefined;

/** Asks GitHub once per page load. Null when up to date, offline, or blocked by CloudTAK's CSP. */
export function checkForUpdate(): Promise<Update | null> {
    return answer ??= ask();
}
