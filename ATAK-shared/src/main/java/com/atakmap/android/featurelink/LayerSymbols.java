package com.atakmap.android.featurelink;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.util.Log;

import com.atakmap.android.icons.UserIcon;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * The first few symbols of a layer, overlapping in a row, taken from its {@link DisplayConfig}:
 * the shape and color or the icon of each value, or the line and fill of a line or area layer.
 */
final class LayerSymbols extends Drawable {

    private static final String TAG = "FeatureLink.Symbols";

    private static final int MAX = 3;
    private static final int SIZE_DP = 28;
    /** How far each symbol moves past the one before it. */
    private static final int STEP_DP = 13;

    /** One symbol: an icon, a marker shape, or a line and fill. Equal ones are drawn once. */
    private static final class Mark {
        final String kind;      // icon path, shape name, "line" or "area"
        final int color, line;
        final Bitmap icon;

        Mark(String kind, int color, int line, Bitmap icon) {
            this.kind = kind;
            this.color = color;
            this.line = line;
            this.icon = icon;
        }

        @Override
        public boolean equals(Object o) {
            return o instanceof Mark && ((Mark) o).kind.equals(kind)
                    && ((Mark) o).color == color && ((Mark) o).line == line;
        }

        @Override
        public int hashCode() {
            return 31 * (31 * kind.hashCode() + color) + line;
        }
    }

    private final List<Mark> marks;
    private final float density;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);

    private LayerSymbols(List<Mark> marks, float density) {
        this.marks = marks;
        this.density = density;
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStrokeCap(Paint.Cap.ROUND);
        setBounds(0, 0, getIntrinsicWidth(), getIntrinsicHeight());
    }

    /**
     * The layer's symbols, or null when it has none of its own (its features then get ATAK's
     * markers).
     *
     * @param atakContext reads custom icons from ATAK's icon database
     */
    static LayerSymbols of(DisplayConfig config, Context atakContext, float density) {
        if (config == null) return null;
        Set<Mark> found = new LinkedHashSet<>();
        if (config.singleShapeStyle != null) found.add(mark(config.singleShapeStyle));
        for (DisplayConfig.ShapeStyle style : config.shapeStyleByValue.values()) {
            if (found.size() >= MAX) break;
            found.add(mark(style));
        }
        if (found.isEmpty() && config.sym != null) addMarkers(config.sym, atakContext, found);
        if (found.isEmpty()) return null;
        List<Mark> marks = new ArrayList<>(found);
        return new LayerSymbols(marks.subList(0, Math.min(MAX, marks.size())), density);
    }

    private static Mark mark(DisplayConfig.ShapeStyle style) {
        return "none".equals(style.fillStyle)
                ? new Mark("line", 0, style.strokeColor, null)
                : new Mark("area", style.fillColor, style.strokeColor, null);
    }

    private static void addMarkers(DisplayConfig.SymConfig sym, Context atakContext,
            Set<Mark> found) {
        switch (sym.type) {
            case "ic":
                add(found, true, sym.usericonPath, sym.shape, sym.color, atakContext);
                break;
            case "uv":
                for (DisplayConfig.UvEntry e : sym.uvEntries) {
                    if (found.size() >= MAX) return;
                    add(found, false, null, sym.shape, e.color, atakContext);
                }
                break;
            case "cb":
                for (DisplayConfig.CbBreak b : sym.cbBreaks) {
                    if (found.size() >= MAX) return;
                    add(found, false, null, sym.shape, b.color, atakContext);
                }
                break;
            case "adv":
            case "rb":
                for (DisplayConfig.UvEntry e : sym.advValues) {
                    if (found.size() >= MAX) return;
                    add(found, e.isIcon, e.usericonPath, e.shape, e.color, atakContext);
                }
                for (DisplayConfig.RbRule r : sym.rbRules) {
                    if (found.size() >= MAX) return;
                    add(found, r.isIcon, r.usericonPath, r.shape, r.color, atakContext);
                }
                break;
            default:
                break;
        }
        if (found.isEmpty() && !"ic".equals(sym.type)) {
            add(found, false, null, sym.shape, sym.color, atakContext);
        }
    }

    private static void add(Set<Mark> found, boolean isIcon, String iconPath, String shape,
            int color, Context atakContext) {
        if (!isIcon) {
            found.add(new Mark(String.valueOf(shape), color, 0, null));
            return;
        }
        // An icon ATAK doesn't have (yet) is left out instead of drawn as something it is not.
        Bitmap icon = iconPath == null ? null : loadIcon(iconPath, atakContext);
        if (icon != null) found.add(new Mark(iconPath, 0, 0, icon));
    }

    private static Bitmap loadIcon(String path, Context atakContext) {
        try {
            return UserIcon.GetIconBitmap(path, atakContext);
        } catch (Exception e) {
            Log.w(TAG, "icon could not be read", e);
            return null;
        }
    }

    @Override public int getIntrinsicWidth() {
        return Math.round((SIZE_DP + (marks.size() - 1) * STEP_DP) * density);
    }

    @Override public int getIntrinsicHeight() {
        return Math.round(SIZE_DP * density);
    }

    @Override
    public void draw(Canvas canvas) {
        canvas.save();
        canvas.translate(getBounds().left, getBounds().top);
        canvas.scale(density, density);
        for (Mark mark : marks) {
            draw(canvas, mark);
            canvas.translate(STEP_DP, 0);
        }
        canvas.restore();
    }

    private void draw(Canvas canvas, Mark mark) {
        if (mark.icon != null) {
            RectF box = new RectF(1, 1, SIZE_DP - 1, SIZE_DP - 1);
            Matrix fit = new Matrix();
            fit.setRectToRect(new RectF(0, 0, mark.icon.getWidth(), mark.icon.getHeight()), box,
                    Matrix.ScaleToFit.CENTER);
            paint.setColor(0xFFFFFFFF);
            canvas.drawBitmap(mark.icon, fit, paint);
            return;
        }
        if ("line".equals(mark.kind)) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(4);
            paint.setColor(mark.line);
            canvas.drawLine(4, 21, 24, 7, paint);
            return;
        }
        boolean area = "area".equals(mark.kind);
        Path path = path(mark.kind);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(mark.color);
        canvas.drawPath(path, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(2.4f);
        paint.setColor(area ? mark.line : 0xFFFFFFFF);
        canvas.drawPath(path, paint);
    }

    /** The marker shapes a layer's setup can name, in a 28 by 28 box. */
    private static Path path(String shape) {
        switch (shape) {
            case "triangle": return polygon(14, 3, 26, 24, 2, 24);
            case "area":
            case "square":   return polygon(4, 4, 24, 4, 24, 24, 4, 24);
            case "diamond":  return polygon(14, 1.5f, 26.5f, 14, 14, 26.5f, 1.5f, 14);
            case "star":     return polygon(14, 2, 17.6f, 9.6f, 25.9f, 10.7f, 19.8f, 16.5f,
                    21.3f, 24.8f, 14, 20.7f, 6.7f, 24.8f, 8.2f, 16.5f, 2.1f, 10.7f, 10.4f, 9.6f);
            case "cross":    return cross();
            case "x": {
                Path x = cross();
                Matrix turn = new Matrix();
                turn.setRotate(45, 14, 14);
                x.transform(turn);
                return x;
            }
            default: {
                Path circle = new Path();
                circle.addCircle(14, 14, 11, Path.Direction.CW);
                return circle;
            }
        }
    }

    private static Path cross() {
        return polygon(10, 2, 18, 2, 18, 10, 26, 10, 26, 18, 18, 18, 18, 26, 10, 26, 10, 18,
                2, 18, 2, 10, 10, 10);
    }

    private static Path polygon(float... xy) {
        Path path = new Path();
        path.moveTo(xy[0], xy[1]);
        for (int i = 2; i + 1 < xy.length; i += 2) path.lineTo(xy[i], xy[i + 1]);
        path.close();
        return path;
    }

    @Override public void setAlpha(int alpha) {
        paint.setAlpha(alpha);
    }

    @Override public void setColorFilter(ColorFilter filter) {
        paint.setColorFilter(filter);
    }

    @Override public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }
}
