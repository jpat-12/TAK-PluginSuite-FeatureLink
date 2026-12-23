package com.featurelink.takx;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;

class UpdateCheckTest {

    @Test
    void picksTheHighestVersionOfThisAppOnly() {
        String tags = "[{\"ref\":\"refs/tags/takx5.8-v2.12.9\"},{\"ref\":\"refs/tags/takx5.8-v2.12.10\"},"
                + "{\"ref\":\"refs/tags/takx5.8-v3.0.0-rc1\"},{\"ref\":\"refs/tags/other-v9.0.0\"}]";
        assertEquals("2.12.10", UpdateCheck.newest(tags, "takx5.8", "2.12.9"));
        assertNull(UpdateCheck.newest(tags, "takx5.8", "2.12.10"));
        assertNull(UpdateCheck.newest(tags, "takx5.8", "2.13.0"));
        assertNull(UpdateCheck.newest("[]", "takx5.8", "2.12.9"));
    }
}
