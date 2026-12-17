package com.featurelink.takx.arcgis;

import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class TokenHostPolicyTest {

    static final String AGOL = "https://www.arcgis.com";
    static final String ENTERPRISE = "https://gis.example.org/portal";

    @Test
    void arcGisOnlineSessionTrustsOnlyArcGisComHosts() {
        assertTrue(TokenHostPolicy.allows("https://services7.arcgis.com/abc/arcgis/rest/services/X/FeatureServer/0", AGOL, null));
        assertTrue(TokenHostPolicy.allows("https://myorg.maps.arcgis.com/sharing/rest/search", AGOL, null));
        assertFalse(TokenHostPolicy.allows("https://evil.example/arcgis/rest/services/X/FeatureServer/0", AGOL, null));
        assertFalse(TokenHostPolicy.allows("https://evilarcgis.com/FeatureServer/0", AGOL, null));
        assertFalse(TokenHostPolicy.allows("https://arcgis.com.evil.example/FeatureServer/0", AGOL, null));
    }

    @Test
    void enterpriseSessionTrustsOnlyItsOwnHost() {
        assertTrue(TokenHostPolicy.allows("https://gis.example.org/server/rest/services/X/FeatureServer/0", ENTERPRISE, null));
        assertTrue(TokenHostPolicy.allows("https://GIS.example.org:7443/server/rest/services/X/FeatureServer/0", ENTERPRISE, null));
        assertFalse(TokenHostPolicy.allows("https://services7.arcgis.com/abc/FeatureServer/0", ENTERPRISE, null));
        assertFalse(TokenHostPolicy.allows("https://other.example.org/server/FeatureServer/0", ENTERPRISE, null));
    }

    @Test
    void approvedHostsAreHonoured() {
        Set<String> approved = Set.of("other.example.org");
        assertTrue(TokenHostPolicy.allows("https://other.example.org/server/FeatureServer/0", ENTERPRISE, approved));
        assertFalse(TokenHostPolicy.allows("https://third.example.org/server/FeatureServer/0", ENTERPRISE, approved));
    }

    @Test
    void neverOverPlainHttpOrWithUserInfo() {
        assertFalse(TokenHostPolicy.allows("http://services7.arcgis.com/abc/FeatureServer/0", AGOL, null));
        assertFalse(TokenHostPolicy.allows("https://www.arcgis.com@evil.example/FeatureServer/0", AGOL, null));
        assertFalse(TokenHostPolicy.allows("https://user:pw@services7.arcgis.com/FeatureServer/0", AGOL, null));
        assertFalse(TokenHostPolicy.allows("ftp://services7.arcgis.com/x", AGOL, null));
        assertFalse(TokenHostPolicy.allows("not a url", AGOL, null));
        assertFalse(TokenHostPolicy.allows(null, AGOL, null));
        assertNull(TokenHostPolicy.tokenHostOf("http://gis.example.org/"));
        assertEquals("gis.example.org", TokenHostPolicy.tokenHostOf("https://gis.example.org./x"));
    }

    @Test
    void restClientDropsTheTokenForAnUntrustedHost() {
        ArcGISRestClient rest = new ArcGISRestClient();
        // No gate installed: fail closed.
        assertNull(rest.gate("https://services7.arcgis.com/x/FeatureServer/0", "T"));
        rest.setTokenGate(url -> TokenHostPolicy.allows(url, AGOL, null));
        assertEquals("T", rest.gate("https://services7.arcgis.com/x/FeatureServer/0", "T"));
        assertNull(rest.gate("https://evil.example/x/FeatureServer/0", "T"));
        assertNull(rest.gate("https://services7.arcgis.com/x/FeatureServer/0", null));
    }
}
