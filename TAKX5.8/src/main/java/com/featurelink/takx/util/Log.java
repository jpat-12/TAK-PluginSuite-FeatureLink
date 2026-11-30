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

    public static void d(String tag, String msg) { logger(tag).debug(msg); }
    public static void i(String tag, String msg) { logger(tag).info(msg); }
    public static void w(String tag, String msg) { logger(tag).warn(msg); }
    public static void w(String tag, String msg, Throwable t) { logger(tag).warn(msg, t); }
    public static void e(String tag, String msg) { logger(tag).error(msg); }
    public static void e(String tag, String msg, Throwable t) { logger(tag).error(msg, t); }
}
