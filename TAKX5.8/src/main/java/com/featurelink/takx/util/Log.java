package com.featurelink.takx.util;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Minimal stand-in for {@code android.util.Log} backed by SLF4J (which TAKX routes to its
 * Log4J2 logs), so the REST/config code shared with the ATAK plugin can stay unchanged.
 */
public final class Log {

    private Log() {}

    private static Logger logger(String tag) {
        return LoggerFactory.getLogger("FeatureLink." + tag);
    }

    /**
     * Messages often carry server- or operator-supplied text (layer names, URLs), so line breaks
     * are flattened to keep one entry per line (log injection). replaceAll("\\R") (any line break) is
     * a form CodeQL recognises as a sanitiser. URLs must also go through ArcGISRestClient.redact().
     */
    private static String oneLine(String msg) {
        return msg == null ? "null" : msg.replaceAll("\\R", " ");
    }

    public static void d(String tag, String msg) { logger(tag).debug(oneLine(msg)); }
    public static void i(String tag, String msg) { logger(tag).info(oneLine(msg)); }
    public static void w(String tag, String msg) { logger(tag).warn(oneLine(msg)); }
    public static void w(String tag, String msg, Throwable t) { logger(tag).warn(oneLine(msg), t); }
    public static void e(String tag, String msg) { logger(tag).error(oneLine(msg)); }
    public static void e(String tag, String msg, Throwable t) { logger(tag).error(oneLine(msg), t); }
}
