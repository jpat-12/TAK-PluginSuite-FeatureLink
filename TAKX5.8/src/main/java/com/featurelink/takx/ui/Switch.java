package com.featurelink.takx.ui;

import javax.swing.JToggleButton;
import javax.swing.plaf.basic.BasicToggleButtonUI;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.util.function.Consumer;

/** An on/off switch. The drawn switch is 52 by 30; the area that takes clicks is 44 high. */
final class Switch extends JToggleButton {

    static final int WIDTH_PX = 52;
    private static final int TRACK = 30;

    /** @param name what it switches, for screen readers */
    Switch(String name, Consumer<Boolean> action) {
        Theme.prepare(this);
        getAccessibleContext().setAccessibleName(name);
        addActionListener(e -> action.accept(isSelected()));
    }

    @Override
    public void updateUI() {
        setUI(new BasicToggleButtonUI());
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(WIDTH_PX, 44);
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        double top = (getHeight() - TRACK) / 2.0;
        Theme.fill(g2, isSelected() ? Theme.ACCENT : Theme.BORDER, 0, top, WIDTH_PX, TRACK, TRACK / 2.0);
        Theme.fill(g2, Color.WHITE, isSelected() ? 25 : 3, top + 3, 24, 24, 12);
        Theme.ring(g2, this, 0, 0, getWidth(), getHeight(), 8);
        g2.dispose();
    }
}
