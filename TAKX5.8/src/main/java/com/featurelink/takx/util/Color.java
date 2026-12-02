package com.featurelink.takx.util;

/**
 * Minimal stand-in for {@code android.graphics.Color} so the display-config code shared with
 * the ATAK plugin can be reused verbatim. Colors are packed ARGB ints, exactly as on Android.
 */
public final class Color {

    public static final int BLACK = 0xFF000000;
    public static final int WHITE = 0xFFFFFFFF;
    public static final int BLUE  = 0xFF0000FF;

    private Color() {}

    public static int rgb(int red, int green, int blue) {
        return argb(255, red, green, blue);
    }

    public static int argb(int alpha, int red, int green, int blue) {
        return ((alpha & 0xFF) << 24) | ((red & 0xFF) << 16) | ((green & 0xFF) << 8) | (blue & 0xFF);
    }

    public static int alpha(int color) { return (color >>> 24) & 0xFF; }
    public static int red(int color)   { return (color >> 16) & 0xFF; }
    public static int green(int color) { return (color >> 8) & 0xFF; }
    public static int blue(int color)  { return color & 0xFF; }

    /**
     * Parses {@code #RRGGBB} or {@code #AARRGGBB}, like Android's {@code Color.parseColor}.
     * (Named colors are not supported; the FeatureLink configurator only emits hex.)
     *
     * @throws IllegalArgumentException for anything else
     */
    public static int parseColor(String colorString) {
        if (colorString == null || !colorString.startsWith("#")) {
            throw new IllegalArgumentException("Unknown color: " + colorString);
        }
        String hex = colorString.substring(1);
        // Only plain hex digits: Long/Integer parsing would also accept a sign.
        if ((hex.length() != 6 && hex.length() != 8) || !hex.chars().allMatch(c -> Character.digit(c, 16) >= 0)) {
            throw new IllegalArgumentException("Unknown color: " + colorString);
        }
        int value = Integer.parseUnsignedInt(hex, 16);
        return hex.length() == 6 ? (value | 0xFF000000) : value;
    }

    /** Converts to an AWT color, keeping alpha. */
    public static java.awt.Color toAwt(int argb) {
        return new java.awt.Color(red(argb), green(argb), blue(argb), alpha(argb));
    }
}
