package com.featurelink.takx.map;

import com.featurelink.takx.util.Color;

import java.awt.BasicStroke;
import java.awt.Graphics2D;
import java.awt.Polygon;
import java.awt.RenderingHints;
import java.awt.Shape;
import java.awt.geom.Ellipse2D;
import java.awt.geom.Path2D;
import java.awt.geom.Rectangle2D;
import java.awt.image.BufferedImage;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Renders the marker icon a display config asks for (shape + fill + outline), the TAKX
 * equivalent of the colored dot the web configurator previews. ATAK can only tint its default
 * marker, but a TAKX map object accepts an arbitrary image via
 * {@code IMapObject.setExternalIconImage}, so the TAKX port shows the real shape.
 *
 * <p>Images are cached by {@link #key}; most layers only have a handful of distinct styles.
 */
public final class MarkerIconFactory {

    /** Icons are drawn at a fixed resolution and scaled by TAKX; this keeps them crisp. */
    private static final int SCALE = 2;

    /** Sharp at 28 px on screens scaled up to 300%. */
    private static final int LIST_SIZE_PX = 40;

    private final Map<String, BufferedImage> cache = new ConcurrentHashMap<>();

    public static String key(String shape, int fillArgb, int outlineArgb, int sizePx) {
        return (shape == null ? "circle" : shape) + ":" + Integer.toHexString(fillArgb) + ":"
                + Integer.toHexString(outlineArgb) + ":" + sizePx;
    }

    public BufferedImage icon(String shape, int fillArgb, int outlineArgb, int sizePx) {
        return cache.computeIfAbsent(key(shape, fillArgb, outlineArgb, sizePx),
                k -> render(shape, fillArgb, outlineArgb, sizePx));
    }

    /**
     * The same drawn shape at a size that stays sharp in a list, from its {@link #key}. Any other
     * icon, such as a layer's own picture, comes back as it is.
     */
    public static BufferedImage enlarged(String key, BufferedImage icon) {
        String[] p = key.split(":");
        if (p.length != 4) return icon;
        try {
            return render(p[0], Integer.parseUnsignedInt(p[1], 16), Integer.parseUnsignedInt(p[2], 16), LIST_SIZE_PX);
        } catch (NumberFormatException e) {
            return icon;
        }
    }

    static BufferedImage render(String shape, int fillArgb, int outlineArgb, int sizePx) {
        int size = Math.max(8, Math.min(64, sizePx)) * SCALE + 4;
        BufferedImage img = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
            float stroke = Math.max(1.5f, size / 12f);
            double pad = stroke + 1;
            double d = size - 2 * pad;
            String s = shape == null ? "circle" : shape;
            boolean lineOnly = s.equals("cross") || s.equals("x");
            Shape outline = shapeFor(s, pad, d);
            if (lineOnly) {
                // Draw the outline color wider underneath so the glyph reads on any background.
                g.setStroke(new BasicStroke(stroke * 2.6f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
                g.setColor(Color.toAwt(outlineArgb));
                g.draw(outline);
                g.setStroke(new BasicStroke(stroke * 1.4f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
                g.setColor(Color.toAwt(fillArgb));
                g.draw(outline);
            } else {
                g.setColor(Color.toAwt(fillArgb));
                g.fill(outline);
                g.setStroke(new BasicStroke(stroke, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
                g.setColor(Color.toAwt(outlineArgb | 0xFF000000));
                g.draw(outline);
            }
        } finally {
            g.dispose();
        }
        return img;
    }

    private static Shape shapeFor(String shape, double pad, double d) {
        switch (shape) {
            case "square":
                return new Rectangle2D.Double(pad, pad, d, d);
            case "diamond": {
                Polygon p = new Polygon();
                p.addPoint((int) Math.round(pad + d / 2), (int) Math.round(pad));
                p.addPoint((int) Math.round(pad + d), (int) Math.round(pad + d / 2));
                p.addPoint((int) Math.round(pad + d / 2), (int) Math.round(pad + d));
                p.addPoint((int) Math.round(pad), (int) Math.round(pad + d / 2));
                return p;
            }
            case "triangle": {
                Path2D.Double p = new Path2D.Double();
                p.moveTo(pad + d / 2, pad);
                p.lineTo(pad + d, pad + d);
                p.lineTo(pad, pad + d);
                p.closePath();
                return p;
            }
            case "cross": {
                Path2D.Double p = new Path2D.Double();
                p.moveTo(pad + d / 2, pad);
                p.lineTo(pad + d / 2, pad + d);
                p.moveTo(pad, pad + d / 2);
                p.lineTo(pad + d, pad + d / 2);
                return p;
            }
            case "x": {
                Path2D.Double p = new Path2D.Double();
                p.moveTo(pad, pad);
                p.lineTo(pad + d, pad + d);
                p.moveTo(pad + d, pad);
                p.lineTo(pad, pad + d);
                return p;
            }
            case "circle":
            default:
                return new Ellipse2D.Double(pad, pad, d, d);
        }
    }
}
