package android.util;

/**
 * JVM stub of android.util.Log for the SDK-free ATAK unit tests (see Color.java beside this
 * file). Every call is a no-op, matching the Gradle build's unitTests.returnDefaultValues.
 */
public final class Log {
    private Log() {}

    public static int d(String tag, String msg) { return 0; }
    public static int d(String tag, String msg, Throwable tr) { return 0; }
    public static int i(String tag, String msg) { return 0; }
    public static int w(String tag, String msg) { return 0; }
    public static int w(String tag, String msg, Throwable tr) { return 0; }
    public static int e(String tag, String msg) { return 0; }
    public static int e(String tag, String msg, Throwable tr) { return 0; }
}
