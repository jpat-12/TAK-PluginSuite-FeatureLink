import { describe, expect, it } from 'vitest';
import { newestVersion } from '../lib/updateCheck.ts';

const TAGS = JSON.stringify([
    { ref: 'refs/tags/cloudtak-v2.12.9' }, { ref: 'refs/tags/cloudtak-v2.12.10' },
    { ref: 'refs/tags/cloudtak-v3.0.0-rc1' }, { ref: 'refs/tags/webtak-v9.0.0' },
]);

describe('newestVersion', () => {
    it('picks the highest version of this app only', () => expect(newestVersion(TAGS, '2.12.9')).toBe('2.12.10'));
    it('is null when up to date or ahead', () => {
        expect(newestVersion(TAGS, '2.12.10')).toBeNull();
        expect(newestVersion(TAGS, '2.13.0')).toBeNull();
        expect(newestVersion('[]', '2.12.9')).toBeNull();
    });
});
