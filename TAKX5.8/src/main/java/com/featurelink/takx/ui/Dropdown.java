package com.featurelink.takx.ui;

import javax.swing.BorderFactory;
import javax.swing.JButton;
import javax.swing.JPopupMenu;
import javax.swing.JRadioButtonMenuItem;
import javax.swing.plaf.basic.BasicButtonUI;
import javax.swing.plaf.basic.BasicRadioButtonMenuItemUI;
import java.awt.BasicStroke;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.geom.RoundRectangle2D;
import java.util.function.Consumer;

/** Shows the current choice; opens a menu to pick another one. */
final class Dropdown extends JButton {

    private final String name;

    /** @param menu fills the menu each time it opens */
    Dropdown(String name, Consumer<JPopupMenu> menu) {
        this.name = name;
        Theme.prepare(this);
        addActionListener(e -> {
            JPopupMenu popup = new JPopupMenu(name);
            popup.setBackground(Theme.BAR);
            popup.setBorder(BorderFactory.createLineBorder(Theme.BORDER));
            menu.accept(popup);
            popup.show(this, 0, getHeight());
        });
    }

    void setValue(String value) {
        setText(value);
        getAccessibleContext().setAccessibleName(name + ": " + value);
    }

    /** One line of the menu. */
    static JRadioButtonMenuItem choice(String text, boolean current, Runnable action) {
        JRadioButtonMenuItem item = new Choice(text, current);
        item.addActionListener(e -> action.run());
        return item;
    }

    @Override
    public void updateUI() {
        setUI(new BasicButtonUI());
    }

    @Override
    public Dimension getPreferredSize() {
        int text = Theme.width(Theme.Weight.SEMIBOLD.at(17, getText()), getText());
        return new Dimension(Math.max(142, text + 12 + 8 + 20 + 10), 44);
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        int w = getWidth();
        int h = getHeight();
        Theme.fill(g2, Theme.BAR, 0, 0, w, h, 8);
        g2.setColor(getModel().isRollover() ? Theme.QUIET : Theme.BORDER);
        g2.setStroke(new BasicStroke(2));
        g2.draw(new RoundRectangle2D.Double(1, 1, w - 2, h - 2, 14, 14));
        Font font = Theme.Weight.SEMIBOLD.at(17, getText());
        g2.setFont(font);
        g2.setColor(Theme.TEXT);
        g2.drawString(Theme.fit(font, getText(), w - 46), 13, Theme.baseline(font, 0, h));
        LineIcon.DOWN.paint(g2, w - 32, (h - 20) / 2.0, 20, Theme.TEXT);
        Theme.ring(g2, this, 0, 0, w, h, 8);
        g2.dispose();
    }

    private static final class Choice extends JRadioButtonMenuItem {

        Choice(String text, boolean current) {
            Theme.plainText(this);
            setText(text);
            setSelected(current);
        }

        @Override
        public void updateUI() {
            setUI(new BasicRadioButtonMenuItemUI());
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(Math.max(170, Theme.width(Theme.Weight.BOLD.at(16, getText()), getText()) + 28), 40);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = Theme.smooth(g);
            g2.setColor(getModel().isArmed() ? Theme.RAISED : Theme.BAR);
            g2.fillRect(0, 0, getWidth(), getHeight());
            Font font = (isSelected() ? Theme.Weight.BOLD : Theme.Weight.REGULAR).at(16, getText());
            g2.setFont(font);
            g2.setColor(isSelected() ? Theme.LINK : Theme.TEXT);
            g2.drawString(getText(), 14, Theme.baseline(font, 0, getHeight()));
            g2.dispose();
        }
    }
}
