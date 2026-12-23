import { describe, expect, it } from 'vitest';
import { newestVersion } from '../lib/updateCheck.ts';

const RELEASE = JSON.stringify({ tag_name: 'v2.12.11', body: '- `cloudtak 2.12.10`\n- `webtak 2.12.11` (new in this release)' });

describe('newestVersion', () => {
    it('picks the version of this app only', () => expect(newestVersion(RELEASE, '2.12.9')).toBe('2.12.10'));
    it('is null when up to date or ahead', () => {
        expect(newestVersion(RELEASE, '2.12.10')).toBeNull();
        expect(newestVersion(RELEASE, '2.13.0')).toBeNull();
        expect(newestVersion('{}', '2.12.9')).toBeNull();
    });
});
