package com.featurelink.takx.ui;

import javax.swing.JButton;
import javax.swing.JToolTip;
import javax.swing.plaf.basic.BasicButtonUI;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;

/** A push button in FeatureLink's look: text, an icon, or both. */
final class ActionButton extends JButton {

    enum Kind {
        MAIN(Theme.ACCENT, Theme.ON_ACCENT),
        RAISED(Theme.RAISED, Theme.TEXT),
        DANGER(Theme.RAISED, Theme.DANGER),
        BARE(null, Theme.TEXT),
        LINK(null, Theme.LINK);

        final Color fill;
        final Color ink;

        Kind(Color fill, Color ink) {
            this.fill = fill;
            this.ink = ink;
        }
    }

    private static final int GAP = 8;
    private static final int SIDE = 14;

    private final Kind kind;
    private final LineIcon icon;
    private int iconSize = 20;
    private float textSize = 16;
    private Dimension size;

    private ActionButton(Kind kind, LineIcon icon, String text, Runnable action) {
        this.kind = kind;
        this.icon = icon;
        Theme.prepare(this);
        setText(text);
        addActionListener(e -> action.run());
    }

    static ActionButton of(Kind kind, LineIcon icon, String text, Runnable action) {
        return new ActionButton(kind, icon, text, action);
    }

    /** @param name what the button does, for the tooltip and for screen readers */
    static ActionButton icon(LineIcon icon, int iconSize, String name, Runnable action) {
        ActionButton b = new ActionButton(Kind.BARE, icon, "", action);
        b.iconSize = iconSize;
        b.describe(name);
        return b;
    }

    void describe(String name) {
        setToolTipText(name);
        getAccessibleContext().setAccessibleName(name);
    }

    ActionButton sized(int width, int height) {
        size = new Dimension(width, height);
        return this;
    }

    ActionButton big() {
        textSize = 17;
        iconSize = 22;
        return this;
    }

    @Override
    public void updateUI() {
        setUI(new BasicButtonUI());
    }

    @Override
    public Dimension getPreferredSize() {
        if (size != null) return size;
        String text = getText();
        if (text.isEmpty()) return new Dimension(44, 44);
        Font font = Theme.Weight.BOLD.at(textSize, text);
        int side = kind.fill == null ? 4 : SIDE;
        return new Dimension(Theme.width(font, text) + 2 * side + (icon == null ? 0 : iconSize + GAP), 44);
    }

    @Override
    public JToolTip createToolTip() {
        JToolTip tip = super.createToolTip();
        Theme.plainText(tip);
        return tip;
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        int w = getWidth();
        int h = getHeight();
        if (kind.fill != null) Theme.fill(g2, isEnabled() ? kind.fill : Theme.RAISED, 0, 0, w, h, 8);
        if (isEnabled() && (getModel().isRollover() || getModel().isArmed())) {
            Theme.fill(g2, Theme.HOVER, 0, 0, w, h, 8);
        }
        Color ink = isEnabled() ? kind.ink : Theme.QUIET;
        String text = getText();
        Font font = (kind == Kind.MAIN ? Theme.Weight.BOLD : Theme.Weight.SEMIBOLD).at(textSize, text);
        int iconSpace = icon == null ? 0 : iconSize + (text.isEmpty() ? 0 : GAP);
        String shown = text.isEmpty() ? "" : Theme.fit(font, text, w - iconSpace - 8);
        double x = (w - iconSpace - Theme.width(font, shown)) / 2.0;
        if (icon != null) icon.paint(g2, x, (h - iconSize) / 2.0, iconSize, ink);
        g2.setFont(font);
        g2.setColor(ink);
        g2.drawString(shown, (float) (x + iconSpace), Theme.baseline(font, 0, h));
        Theme.ring(g2, this, 0, 0, w, h, 8);
        g2.dispose();
    }
}
