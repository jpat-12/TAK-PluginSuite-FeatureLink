package com.featurelink.takx.map;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * Builds the CoT event XML for one feature marker. TAKX turns imported CoT into markers the
 * same way it does for events from the network, which is the supported way to make a
 * {@code gov.tak.cot/Marker} with a given UID and type.
 */
public final class CotXml {

    private static final DateTimeFormatter TIME = DateTimeFormatter
            .ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC);

    /** Feature markers are refreshed and removed by FeatureLink itself, so they never go stale on their own. */
    static final long STALE_MS = 365L * 24 * 60 * 60 * 1000;

    private CotXml() { }

    public static String marker(MapBridge.Marker m, long nowMs) {
        String now = TIME.format(Instant.ofEpochMilli(nowMs));
        String stale = TIME.format(Instant.ofEpochMilli(nowMs + STALE_MS));
        String hae = Double.isNaN(m.hae) ? "9999999.0" : num(m.hae);
        StringBuilder sb = new StringBuilder(256);
        sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>")
          .append("<event version=\"2.0\" uid=\"").append(esc(m.uid))
          .append("\" type=\"").append(esc(m.cotType == null || m.cotType.isEmpty() ? "a-u-G" : m.cotType))
          .append("\" how=\"h-g-i-g-o\" time=\"").append(now)
          .append("\" start=\"").append(now)
          .append("\" stale=\"").append(stale).append("\">")
          .append("<point lat=\"").append(num(m.lat))
          .append("\" lon=\"").append(num(m.lon))
          .append("\" hae=\"").append(hae)
          .append("\" ce=\"9999999.0\" le=\"9999999.0\"/>")
          .append("<detail><contact callsign=\"").append(esc(m.label)).append("\"/>");
        if (m.remarks != null && !m.remarks.isEmpty()) {
            sb.append("<remarks>").append(esc(m.remarks)).append("</remarks>");
        }
        sb.append("</detail></event>");
        return sb.toString();
    }

    /** Everything in the event except the timestamps, to tell whether a re-import is needed. */
    public static String signature(MapBridge.Marker m) {
        return m.cotType + '\u0000' + m.label + '\u0000' + m.remarks + '\u0000'
                + num(m.lat) + '\u0000' + num(m.lon) + '\u0000' + m.hae;
    }

    private static String num(double d) {
        return Double.toString(d);
    }

    /** XML-escapes text and drops characters XML 1.0 cannot carry. */
    static String esc(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder(s.length() + 16);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '&': sb.append("&amp;"); break;
                case '<': sb.append("&lt;"); break;
                case '>': sb.append("&gt;"); break;
                case '"': sb.append("&quot;"); break;
                case '\'': sb.append("&apos;"); break;
                case '\n': sb.append("&#10;"); break;
                case '\r': break;
                case '\t': sb.append("&#9;"); break;
                default:
                    if (c >= 0x20 && c != 0xFFFE && c != 0xFFFF) sb.append(c);
            }
        }
        return sb.toString();
    }
}
