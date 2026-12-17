package com.featurelink.takx.map;

import org.json.JSONObject;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class RendererSymbolsTest {

    private static JSONObject sms(String rgb) {
        return new JSONObject("{\"type\":\"esriSMS\",\"style\":\"esriSMSCircle\",\"color\":[" + rgb + ",255],\"size\":8}");
    }

    @Test
    void classicUniqueValueMatchesNumbersWrittenDifferently() {
        JSONObject r = new JSONObject().put("type", "uniqueValue").put("field1", "Kind")
                .put("uniqueValueInfos", new org.json.JSONArray()
                        .put(new JSONObject().put("value", "1").put("symbol", sms("255,0,0")))
                        .put(new JSONObject().put("value", "2").put("symbol", sms("0,255,0"))))
                .put("defaultSymbol", sms("0,0,255"));
        RendererSymbols s = RendererSymbols.from(r, new MarkerIconFactory());
        assertNotNull(s);
        String red = s.iconFor(Map.of("kind", "1.0")).key;
        String green = s.iconFor(Map.of("Kind", "2")).key;
        String blue = s.iconFor(Map.of("Kind", "7")).key;
        assertNotEquals(red, green);
        assertNotEquals(green, blue);
        assertTrue(red.contains("ffff0000"), red);
    }

    @Test
    void multiFieldValuesUseTheDelimiter() {
        JSONObject r = new JSONObject("{\"type\":\"uniqueValue\",\"field1\":\"a\",\"field2\":\"b\",\"fieldDelimiter\":\"|\","
                + "\"uniqueValueGroups\":[{\"classes\":[{\"values\":[[\"x\",\"y\"]],\"symbol\":"
                + sms("1,2,3") + "}]}]}");
        RendererSymbols s = RendererSymbols.from(r, new MarkerIconFactory());
        assertNotNull(s.iconFor(Map.of("a", "x", "b", "y")));
        assertNull(s.iconFor(Map.of("a", "x", "b", "z")), "no default symbol: keep the CoT icon");
    }

    @Test
    void classBreaksPickTheRange() {
        JSONObject r = new JSONObject("{\"type\":\"classBreaks\",\"field\":\"n\",\"minValue\":0,\"classBreakInfos\":["
                + "{\"classMaxValue\":10,\"symbol\":" + sms("255,0,0") + "},"
                + "{\"classMaxValue\":20,\"symbol\":" + sms("0,255,0") + "}]}");
        RendererSymbols s = RendererSymbols.from(r, new MarkerIconFactory());
        assertTrue(s.iconFor(Map.of("n", "0")).key.contains("ffff0000"));
        assertTrue(s.iconFor(Map.of("n", "10")).key.contains("ffff0000"));
        assertTrue(s.iconFor(Map.of("n", "10.5")).key.contains("ff00ff00"));
        assertNull(s.iconFor(Map.of("n", "25")));
    }

    @Test
    void undrawableRendererGivesNothing() {
        assertNull(RendererSymbols.from(new JSONObject("{\"type\":\"simple\",\"symbol\":{\"type\":\"esriSLS\"}}"),
                new MarkerIconFactory()));
        assertNull(RendererSymbols.decodeImage("not base64!", ""));
    }
}
