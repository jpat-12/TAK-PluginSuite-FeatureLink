package com.featurelink.takx.ui;

import org.junit.jupiter.api.Test;

import java.awt.geom.Rectangle2D;

import static org.junit.jupiter.api.Assertions.*;

class SvgPathTest {

    private static void bounds(String data, double x, double y, double w, double h) {
        Rectangle2D b = SvgPath.parse(data).getBounds2D();
        assertEquals(x, b.getX(), 0.05, data);
        assertEquals(y, b.getY(), 0.05, data);
        assertEquals(w, b.getWidth(), 0.05, data);
        assertEquals(h, b.getHeight(), 0.05, data);
    }

    @Test
    void readsLines() {
        bounds("M18 6 6 18", 6, 6, 12, 12);
        bounds("M9 18l6-6-6-6", 9, 6, 6, 12);
        bounds("M10 11v6h-3.5", 6.5, 11, 3.5, 6);
    }

    @Test
    void readsArcs() {
        bounds("M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0z", 2, 2, 20, 20);
        bounds("M0 0a5 5 0 0 1 10 0", 0, -5, 10, 5);
        bounds("M0 0a5 5 0 0 0 10 0", 0, 0, 10, 5);
        bounds("M0 0A1 1 0 0 1 10 0", 0, -5, 10, 5);
    }

    @Test
    void everyIconStaysOnItsGrid() {
        for (LineIcon icon : LineIcon.values()) {
            Rectangle2D b = icon.bounds();
            assertTrue(new Rectangle2D.Double(1, 1, 22, 22).contains(b), icon + " " + b);
        }
    }

    @Test
    void refusesWhatItCannotDraw() {
        assertThrows(IllegalArgumentException.class, () -> SvgPath.parse("M0 0Q1 1 2 2"));
        assertThrows(IllegalArgumentException.class, () -> SvgPath.parse("M0 0L1"));
    }
}
