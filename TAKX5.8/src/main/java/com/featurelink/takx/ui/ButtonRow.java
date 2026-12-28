package com.featurelink.takx.ui;

import javax.swing.JComponent;
import java.awt.Component;
import java.awt.Dimension;

/** Buttons of equal width side by side, or under each other when their text would not fit. */
final class ButtonRow extends JComponent implements FitsWidth {

    private static final int GAP = 8;

    private final int height;

    ButtonRow(int height, ActionButton... buttons) {
        this.height = height;
        for (ActionButton b : buttons) add(b);
    }

    private boolean stacked(int width) {
        int n = getComponentCount();
        int each = (width - (n - 1) * GAP) / n;
        for (Component c : getComponents()) {
            if (c.getPreferredSize().width - 12 > each) return true;
        }
        return false;
    }

    @Override
    public int heightFor(int width) {
        int n = getComponentCount();
        return stacked(width) ? n * height + (n - 1) * GAP : height;
    }

    @Override
    public void doLayout() {
        int n = getComponentCount();
        boolean stacked = stacked(getWidth());
        double each = stacked ? getWidth() : (getWidth() - (n - 1) * GAP) / (double) n;
        for (int i = 0; i < n; i++) {
            int x = stacked ? 0 : (int) Math.round(i * (each + GAP));
            getComponent(i).setBounds(x, stacked ? i * (height + GAP) : 0, (int) Math.round(each), height);
        }
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(FeatureLinkPanel.WIDTH_PX, heightFor(FeatureLinkPanel.WIDTH_PX));
    }
}
