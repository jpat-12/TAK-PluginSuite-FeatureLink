package com.atakmap.android.featurelink;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class UpdateCheckTest {

    @Test
    public void updateCheckPicksTheHighestVersionOfThisAppOnly() {
        String tags = "[{\"ref\":\"refs/tags/atak5.6-v2.12.9\"},{\"ref\":\"refs/tags/atak5.6-v2.12.10\"},"
                + "{\"ref\":\"refs/tags/atak5.6-v3.0.0-rc1\"},{\"ref\":\"refs/tags/other-v9.0.0\"}]";
        assertEquals("2.12.10", UpdateCheck.newest(tags, "atak5.6", "2.12.9"));
        assertNull(UpdateCheck.newest(tags, "atak5.6", "2.12.10"));
        assertNull(UpdateCheck.newest(tags, "atak5.6", "2.13.0"));
        assertNull(UpdateCheck.newest("[]", "atak5.6", "2.12.9"));
    }
}
