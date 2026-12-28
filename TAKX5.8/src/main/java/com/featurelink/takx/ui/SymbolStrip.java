package com.featurelink.takx.ui;

import javax.swing.JComponent;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.util.List;

/** Up to three of the icons a layer's markers have on the map, partly over each other. */
final class SymbolStrip extends JComponent {

    private static final int MOST = 3;
    private static final int SIZE = 28;
    private static final int STEP = 13;

    private List<BufferedImage> symbols = List.of();
    private int most = MOST;

    void setSymbols(List<BufferedImage> all) {
        List<BufferedImage> next = all.subList(0, Math.min(MOST, all.size()));
        if (next.equals(symbols)) return;
        symbols = List.copyOf(next);
        revalidate();
        repaint();
    }

    void setMost(int most) {
        this.most = most;
    }

    private int count() {
        return Math.min(most, symbols.size());
    }

    @Override
    public Dimension getPreferredSize() {
        int n = count();
        return new Dimension(n == 0 ? 0 : SIZE + (n - 1) * STEP, SIZE);
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        g2.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        for (int i = 0; i < count(); i++) {
            BufferedImage s = symbols.get(i);
            double scale = (double) SIZE / Math.max(s.getWidth(), s.getHeight());
            int w = (int) Math.round(s.getWidth() * scale);
            int h = (int) Math.round(s.getHeight() * scale);
            g2.drawImage(s, i * STEP + (SIZE - w) / 2, (SIZE - h) / 2, w, h, null);
        }
        g2.dispose();
    }
}
