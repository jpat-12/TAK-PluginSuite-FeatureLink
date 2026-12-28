package com.featurelink.takx.ui;

import java.awt.geom.AffineTransform;
import java.awt.geom.Arc2D;
import java.awt.geom.Path2D;
import java.awt.geom.Point2D;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads the path data of the bundled line icons, so they are drawn as shapes and stay sharp at
 * every screen scale. Knows the commands those icons use: M, L, H, V, C, A and Z, in both cases.
 */
final class SvgPath {

    private static final Pattern TOKEN = Pattern.compile("[A-Za-z]|-?(?:\\d*\\.\\d+|\\d+)");

    private final Matcher tokens;
    private final Path2D.Double path = new Path2D.Double();

    private SvgPath(String data) {
        tokens = TOKEN.matcher(data);
    }

    static Path2D parse(String data) {
        return new SvgPath(data).read();
    }

    private Path2D read() {
        char command = 0;
        boolean more = tokens.find();
        while (more) {
            String t = tokens.group();
            if (Character.isLetter(t.charAt(0))) {
                command = t.charAt(0);
                if (command == 'Z' || command == 'z') {
                    path.closePath();
                    more = tokens.find();
                    continue;
                }
                tokens.find();
            }
            segment(command);
            // More numbers after a move are lines, as SVG defines it.
            if (command == 'M') command = 'L';
            if (command == 'm') command = 'l';
            more = tokens.find();
        }
        return path;
    }

    /** One set of numbers for {@code command}; the first is already the current token. */
    private void segment(char command) {
        boolean relative = Character.isLowerCase(command);
        Point2D at = path.getCurrentPoint();
        double x = relative && at != null ? at.getX() : 0;
        double y = relative && at != null ? at.getY() : 0;
        switch (Character.toUpperCase(command)) {
            case 'M': {
                double nx = x + number();
                path.moveTo(nx, y + next());
                break;
            }
            case 'L': {
                double nx = x + number();
                path.lineTo(nx, y + next());
                break;
            }
            case 'H':
                path.lineTo(x + number(), at.getY());
                break;
            case 'V':
                path.lineTo(at.getX(), y + number());
                break;
            case 'C': {
                double x1 = x + number();
                double y1 = y + next();
                double x2 = x + next();
                double y2 = y + next();
                double x3 = x + next();
                path.curveTo(x1, y1, x2, y2, x3, y + next());
                break;
            }
            case 'A': {
                double rx = number();
                double ry = next();
                next(); // Rotation: always 0 in these icons.
                boolean large = next() != 0;
                boolean sweep = next() != 0;
                double nx = x + next();
                arc(at.getX(), at.getY(), rx, ry, large, sweep, nx, y + next());
                break;
            }
            default:
                throw new IllegalArgumentException("Unsupported path command " + command);
        }
    }

    private double number() {
        return Double.parseDouble(tokens.group());
    }

    private double next() {
        if (!tokens.find()) throw new IllegalArgumentException("Path data ends too early");
        return number();
    }

    /** SVG gives an arc by its end points; Java2D wants the center and angles (SVG spec, B.2.4). */
    private void arc(double x1, double y1, double rx, double ry, boolean large, boolean sweep, double x2, double y2) {
        double dx = (x1 - x2) / 2 / rx;
        double dy = (y1 - y2) / 2 / ry;
        double d = dx * dx + dy * dy;
        if (d == 0) return;
        double grow = Math.max(1, Math.sqrt(d));
        rx *= grow;
        ry *= grow;
        double k = Math.sqrt(Math.max(0, grow * grow / d - 1)) * (large == sweep ? -1 : 1);
        double cx = (x1 + x2) / 2 + k * dy * rx / grow;
        double cy = (y1 + y2) / 2 - k * dx * ry / grow;
        double start = Math.toDegrees(Math.atan2(-(y1 - cy) / ry, (x1 - cx) / rx));
        double end = Math.toDegrees(Math.atan2(-(y2 - cy) / ry, (x2 - cx) / rx));
        double extent = end - start;
        if (sweep && extent > 0) extent -= 360;
        if (!sweep && extent < 0) extent += 360;
        path.append(new Arc2D.Double(cx - rx, cy - ry, 2 * rx, 2 * ry, start, extent, Arc2D.OPEN)
                .getPathIterator(new AffineTransform()), true);
    }
}
