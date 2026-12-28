package com.featurelink.takx.ui;

import com.featurelink.takx.util.Log;

import javax.swing.AbstractButton;
import javax.swing.JComponent;
import javax.swing.KeyStroke;
import javax.swing.UIManager;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Cursor;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.Toolkit;
import java.awt.event.FocusEvent;
import java.awt.event.FocusListener;
import java.awt.font.FontRenderContext;
import java.awt.geom.Path2D;
import java.awt.geom.RoundRectangle2D;
import java.io.InputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * FeatureLink's colors, font and drawing helpers. Everything is set on the panel's own components:
 * {@link UIManager} belongs to TAKX, and a change there would show in TAKX and in other plugins.
 */
final class Theme {

    static final Color GROUND = new Color(0x0E2C38);
    static final Color BAR = new Color(0x091F28);
    static final Color RAISED = new Color(0x1D4757);
    static final Color LINE = new Color(0x28505F);
    static final Color BORDER = new Color(0x3C6A7B);
    static final Color TEXT = new Color(0xF4F9F8);
    static final Color QUIET = new Color(0xA9C6CE);
    static final Color ACCENT = new Color(0x00BBEE);
    static final Color ON_ACCENT = new Color(0x04212B);
    static final Color LINK = new Color(0x5FD6F7);
    static final Color DANGER = new Color(0xF2A99B);
    static final Color HOVER = new Color(255, 255, 255, 20);

    /** Space between the panel's edge and its content. */
    static final int EDGE = 14;

    private static final String RING = "featurelink.focusRing";
    private static final FontRenderContext MEASURE = new FontRenderContext(null, true, true);
    private static final Map<Font, Double> CAP_HEIGHTS = new ConcurrentHashMap<>();

    enum Weight {
        REGULAR("overpass_regular.ttf", Font.PLAIN),
        SEMIBOLD("overpass_semibold.ttf", Font.BOLD),
        BOLD("overpass_bold.ttf", Font.BOLD);

        private final Font overpass;
        private final Font fallback;

        Weight(String file, int style) {
            fallback = new Font(Font.SANS_SERIF, style, 1);
            Font f = null;
            try (InputStream in = Theme.class.getResourceAsStream("/fonts/" + file)) {
                f = Font.createFont(Font.TRUETYPE_FONT, in);
            } catch (Exception e) {
                Log.w("Theme", "Using the system font; could not load " + file + ": " + e.getMessage());
            }
            overpass = f;
        }

        /** Overpass has Latin letters only, so any other text gets the system font. */
        Font at(float size, String text) {
            Font base = overpass != null && overpass.canDisplayUpTo(text) < 0 ? overpass : fallback;
            return base.deriveFont(size);
        }
    }

    private Theme() { }

    static Graphics2D smooth(Graphics g) {
        Graphics2D g2 = (Graphics2D) g.create();
        g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g2.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
        g2.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
        g2.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        Object desktop = Toolkit.getDefaultToolkit().getDesktopProperty("awt.font.desktophints");
        if (desktop instanceof Map<?, ?> hints) g2.addRenderingHints(hints);
        return g2;
    }

    static int width(Font font, String text) {
        return (int) Math.ceil(font.getStringBounds(text, MEASURE).getWidth());
    }

    /**
     * Baseline that puts capital letters in the middle of a line. Overpass sits high in its own line
     * box, so centering by ascent and descent would leave text above the middle.
     */
    static float baseline(Font font, double top, double height) {
        double cap = CAP_HEIGHTS.computeIfAbsent(font,
                f -> f.createGlyphVector(MEASURE, "H").getVisualBounds().getHeight());
        return (float) (top + (height + cap) / 2);
    }

    /** {@code text} cut to fit {@code max} pixels, ending in an ellipsis when something is left out. */
    static String fit(Font font, String text, int max) {
        if (width(font, text) <= max) return text;
        int low = 0;
        int high = text.length();
        while (low < high) {
            int mid = (low + high + 1) / 2;
            if (width(font, text.substring(0, mid).stripTrailing() + "…") <= max) low = mid;
            else high = mid - 1;
        }
        if (low > 0 && Character.isHighSurrogate(text.charAt(low - 1))) low--;
        return text.substring(0, low).stripTrailing() + "…";
    }

    /** Never read text from a layer, a server or a file as HTML: Swing would load what it links to. */
    static void plainText(JComponent c) {
        c.putClientProperty("html.disable", Boolean.TRUE);
    }

    /** Common setup of the buttons that paint themselves. */
    static void prepare(AbstractButton b) {
        plainText(b);
        b.setOpaque(false);
        b.setBorder(null);
        b.setBorderPainted(false);
        b.setContentAreaFilled(false);
        b.setRolloverEnabled(true);
        b.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        for (String key : new String[] {"SPACE", "ENTER"}) {
            b.getInputMap().put(KeyStroke.getKeyStroke(key), "pressed");
            b.getInputMap().put(KeyStroke.getKeyStroke("released " + key), "released");
        }
        trackKeyboardFocus(b);
    }

    /** Shows the focus ring for keyboard use, not after a mouse click. */
    static void trackKeyboardFocus(JComponent c) {
        c.addFocusListener(new FocusListener() {
            @Override
            public void focusGained(FocusEvent e) {
                // Back in this window: as it was before.
                if (e.getCause() != FocusEvent.Cause.ACTIVATION) {
                    c.putClientProperty(RING, e.getCause() != FocusEvent.Cause.MOUSE_EVENT);
                }
                c.repaint();
            }

            @Override
            public void focusLost(FocusEvent e) {
                c.repaint();
            }
        });
    }

    /** Shows the ring on {@code c} as soon as it has the focus, however it got it. */
    static void announceFocus(JComponent c) {
        c.putClientProperty(RING, Boolean.TRUE);
    }

    static boolean showsRing(JComponent c) {
        return c.isFocusOwner() && Boolean.TRUE.equals(c.getClientProperty(RING));
    }

    static void ring(Graphics2D g, JComponent c, double x, double y, double w, double h, double radius) {
        if (!showsRing(c)) return;
        g.setColor(GROUND);
        g.setStroke(new BasicStroke(5));
        g.draw(new RoundRectangle2D.Double(x + 1.5, y + 1.5, w - 3, h - 3, radius * 2, radius * 2));
        g.setColor(Color.WHITE);
        g.setStroke(new BasicStroke(2));
        g.draw(new RoundRectangle2D.Double(x + 1, y + 1, w - 2, h - 2, radius * 2, radius * 2));
    }

    static void fill(Graphics2D g, Color color, double x, double y, double w, double h, double radius) {
        g.setColor(color);
        g.fill(new RoundRectangle2D.Double(x, y, w, h, radius * 2, radius * 2));
    }

    /** FeatureLink's three stacked layers, drawn so they stay sharp at every screen scale. */
    static void logo(Graphics2D g, double x, double y, double size) {
        Graphics2D copy = (Graphics2D) g.create();
        copy.translate(x, y);
        copy.scale(size / 48, size / 48);
        sheet(copy, new Color(0x0099CC), 24);
        sheet(copy, ACCENT, 16);
        sheet(copy, Color.WHITE, 8);
        copy.dispose();
    }

    private static void sheet(Graphics2D g, Color color, int top) {
        Path2D.Double p = new Path2D.Double();
        p.moveTo(24, top);
        p.lineTo(44, top + 8);
        p.lineTo(24, top + 16);
        p.lineTo(4, top + 8);
        p.closePath();
        g.setColor(color);
        g.fill(p);
    }
}
