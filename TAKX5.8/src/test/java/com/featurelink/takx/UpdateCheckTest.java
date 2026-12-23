package com.featurelink.takx;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;

class UpdateCheckTest {

    @Test
    void picksTheVersionOfThisAppOnly() {
        String release = "{\"tag_name\":\"v2.12.11\",\"body\":\"- `takx5.8 2.12.10`\\n- `atak5.7 2.12.11` (new in this release)\"}";
        assertEquals("2.12.10", UpdateCheck.newest(release, "takx5.8", "2.12.9"));
        assertNull(UpdateCheck.newest(release, "takx5.8", "2.12.10"));
        assertNull(UpdateCheck.newest(release, "takx5.8", "2.13.0"));
        assertNull(UpdateCheck.newest("[]", "takx5.8", "2.12.9"));
    }
}
