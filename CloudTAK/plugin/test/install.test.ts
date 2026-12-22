// install.sh puts the plugin where each CloudTAK layout loads it from. Runs the real script with
// --no-build against throwaway checkouts, so nothing here needs CloudTAK or Docker.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const INSTALL = resolve(import.meta.dirname, '../../install.sh');
const LOCAL = 'app/plugins-local/featurelink';
const SHIM = 'app/plugins/featurelink.ts';
const LEGACY = 'api/web/plugins/featurelink';

let ct: string;
const put = (path: string, text = '') => {
    mkdirSync(dirname(join(ct, path)), { recursive: true });
    writeFileSync(join(ct, path), text);
};
const has = (path: string) => existsSync(join(ct, path));
const run = (...args: string[]) =>
    execFileSync('bash', [INSTALL, '--no-build', ...args, ct], { encoding: 'utf8', stdio: 'pipe' });

beforeEach(() => { ct = mkdtempSync(join(tmpdir(), 'fl-install-')); });
afterEach(() => { rmSync(ct, { recursive: true, force: true }); });

describe('install.sh on the app/ layout (CloudTAK 13.102+ and 14)', () => {
    beforeEach(() => {
        put('package.json', '{\n    "version": "14.19.2"\n}\n');
        put('app/plugin.ts');
    });

    it('installs outside app/plugins/ and adds the file CloudTAK loads', () => {
        expect(run()).toContain('14.19.2, app/ layout');
        expect(has(`${LOCAL}/index.ts`)).toBe(true);
        expect(readFileSync(join(ct, SHIM), 'utf8'))
            // A pattern, not the literal line: CI's clean-clone check would read that as an import here.
            .toMatch(/^export \{ default \} from ['"]\.\.\/plugins-local\/featurelink\/index\.ts['"];$/m);
        // .dockerignore drops folders here, so the plugin must not be one.
        expect(has('app/plugins/featurelink')).toBe(false);
    });

    it('leaves the dev-only files behind, including the stand-in @tak-ps/cloudtak types', () => {
        run();
        for (const f of ['types', 'test', 'node_modules', 'package.json', 'tsconfig.json']) {
            expect(has(`${LOCAL}/${f}`), f).toBe(false);
        }
    });

    it('replaces copies from earlier installs, which would load the plugin twice', () => {
        put('app/plugins/featurelink/index.ts');
        put(`${LEGACY}/index.ts`);
        put(`${LOCAL}/removed-in-this-version.ts`);
        run();
        expect(has('app/plugins/featurelink')).toBe(false);
        expect(has(LEGACY)).toBe(false);
        expect(has(`${LOCAL}/removed-in-this-version.ts`)).toBe(false);
    });

    it('can be run again, and --remove takes everything out', () => {
        run();
        run();
        put('app/plugins/other.ts');
        run('--remove');
        expect(has(LOCAL)).toBe(false);
        expect(has(SHIM)).toBe(false);
        expect(has('app/plugins/other.ts')).toBe(true);
    });

    it('stops before touching a loader file it did not write', () => {
        put(SHIM, 'export default class {}\n');
        expect(() => run()).toThrow(/did not write it/);
        expect(() => run('--remove')).toThrow(/did not write it/);
        expect(readFileSync(join(ct, SHIM), 'utf8')).toBe('export default class {}\n');
        expect(has(LOCAL)).toBe(false);
    });
});

describe('install.sh on other trees', () => {
    it('still uses api/web/plugins/ on older CloudTAK', () => {
        mkdirSync(join(ct, 'api/web'), { recursive: true });
        run();
        expect(has(`${LEGACY}/index.ts`)).toBe(true);
        expect(has('app')).toBe(false);
        run('--remove');
        expect(has(LEGACY)).toBe(false);
    });

    it('refuses a folder that is not CloudTAK', () => {
        mkdirSync(join(ct, 'api'), { recursive: true });
        expect(() => run()).toThrow(/not a CloudTAK checkout/);
    });
});
