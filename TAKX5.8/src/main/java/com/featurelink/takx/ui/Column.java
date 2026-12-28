package com.featurelink.takx.ui;

import javax.swing.JPanel;
import javax.swing.JViewport;
import javax.swing.Scrollable;
import java.awt.Component;
import java.awt.Dimension;
import java.awt.Insets;
import java.awt.Rectangle;

/**
 * Stacks its children at full width and asks each one how tall it is at that width. Swing's own
 * layouts can't do that, so wrapped text would be cut off in a narrow panel. In a scroll pane it
 * always takes the visible width, so there is only up and down scrolling.
 */
class Column extends JPanel implements Scrollable, FitsWidth {

    private final int gap;

    Column(int gap) {
        super(null);
        this.gap = gap;
        setOpaque(false);
    }

    static int height(Component c, int width) {
        return c instanceof FitsWidth ? ((FitsWidth) c).heightFor(width) : c.getPreferredSize().height;
    }

    @Override
    public int heightFor(int width) {
        return place(width, false);
    }

    @Override
    public void doLayout() {
        place(getWidth(), true);
    }

    private int place(int width, boolean apply) {
        Insets in = getInsets();
        int inner = width - in.left - in.right;
        int y = in.top;
        boolean first = true;
        for (Component c : getComponents()) {
            if (!c.isVisible()) continue;
            if (!first) y += gap;
            first = false;
            int h = height(c, inner);
            if (apply) c.setBounds(in.left, y, inner, h);
            y += h;
        }
        return y + in.bottom;
    }

    @Override
    public Dimension getPreferredSize() {
        int width = getParent() instanceof JViewport ? getParent().getWidth() : getWidth();
        if (width <= 0) width = FeatureLinkPanel.WIDTH_PX;
        return new Dimension(width, heightFor(width));
    }

    @Override public Dimension getPreferredScrollableViewportSize() { return getPreferredSize(); }
    @Override public int getScrollableUnitIncrement(Rectangle r, int o, int d) { return 22; }
    @Override public int getScrollableBlockIncrement(Rectangle r, int o, int d) { return r.height - 44; }
    @Override public boolean getScrollableTracksViewportWidth() { return true; }
    @Override public boolean getScrollableTracksViewportHeight() { return false; }
}
