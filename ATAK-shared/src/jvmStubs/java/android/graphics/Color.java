package android.graphics;

/**
 * JVM stub of the parts of android.graphics.Color that the SDK-free ATAK unit tests compile
 * against (C-14, #7). Used ONLY by .github/scripts/atak_jvm_tests.sh, which compiles a few
 * plain-Java ATAK sources without the licensed ATAK SDK. Not a Gradle source set: the real
 * Android build uses android.jar. The constants must equal Android's, because javac inlines
 * them into the classes under test.
 */
public final class Color {
    public static final int BLACK       = 0xFF000000;
    public static final int BLUE        = 0xFF0000FF;
    public static final int RED         = 0xFFFF0000;
    public static final int TRANSPARENT = 0;
    public static final int WHITE       = 0xFFFFFFFF;
    public static final int YELLOW      = 0xFFFFFF00;

    private Color() {}

    public static int argb(int alpha, int red, int green, int blue) {
        return (alpha << 24) | (red << 16) | (green << 8) | blue;
    }

    public static int parseColor(String colorString) {
        if (colorString == null || !colorString.startsWith("#")) {
            throw new IllegalArgumentException("Unknown color");
        }
        long color = Long.parseLong(colorString.substring(1), 16);
        if (colorString.length() == 7) {
            color |= 0x00000000FF000000L;
        } else if (colorString.length() != 9) {
            throw new IllegalArgumentException("Unknown color");
        }
        return (int) color;
    }
}
