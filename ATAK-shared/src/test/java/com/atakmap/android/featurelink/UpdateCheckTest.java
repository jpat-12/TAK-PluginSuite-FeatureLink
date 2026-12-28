package com.atakmap.android.featurelink;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class UpdateCheckTest {

    @Test
    public void updateCheckPicksTheVersionOfThisAppOnly() {
        String release = "{\"tag_name\":\"v2.12.11\",\"body\":\"- `atak5.6 2.12.10`\\n- `atak5.7 2.12.11` (new in this release)\"}";
        assertEquals("2.12.10", UpdateCheck.newest(release, "atak5.6", "2.12.9"));
        assertNull(UpdateCheck.newest(release, "atak5.6", "2.12.10"));
        assertNull(UpdateCheck.newest(release, "atak5.6", "2.13.0"));
        assertNull(UpdateCheck.newest("[]", "atak5.6", "2.12.9"));
    }
}
