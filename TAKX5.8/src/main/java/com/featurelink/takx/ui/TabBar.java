package com.featurelink.takx.ui;

import javax.swing.JComponent;
import javax.swing.JToggleButton;
import javax.swing.plaf.basic.BasicToggleButtonUI;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.geom.Rectangle2D;

/** The top bar of the two main pages: logo, the tabs, and the account button. */
final class TabBar extends JComponent {

    static final int HEIGHT_PX = 54;
    private static final int LOGO = 30;

    private final Tab layers;
    private final Tab position;
    final ActionButton account;

    TabBar(Runnable openLayers, Runnable openPosition, Runnable openAccount) {
        layers = new Tab("Layers", openLayers);
        position = new Tab("My position", openPosition);
        account = ActionButton.icon(LineIcon.ACCOUNT, 26, "Account and settings", openAccount);
        add(layers);
        add(position);
        add(account);
    }

    void select(boolean layersPage) {
        layers.setSelected(layersPage);
        position.setSelected(!layersPage);
    }

    JComponent selected() {
        return layers.isSelected() ? layers : position;
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(FeatureLinkPanel.WIDTH_PX, HEIGHT_PX);
    }

    @Override
    public void doLayout() {
        int x = 12 + LOGO + 8;
        for (Tab t : new Tab[] {layers, position}) {
            int w = t.getPreferredSize().width;
            t.setBounds(x, 6, w, HEIGHT_PX - 6);
            x += w;
        }
        account.setBounds(getWidth() - 6 - 44, 5, 44, 44);
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        g2.setColor(Theme.BAR);
        g2.fillRect(0, 0, getWidth(), getHeight());
        Theme.logo(g2, 12, 12, LOGO);
        g2.dispose();
    }

    private static final class Tab extends JToggleButton {

        Tab(String text, Runnable action) {
            Theme.prepare(this);
            setText(text);
            addActionListener(e -> action.run());
        }

        @Override
        public void updateUI() {
            setUI(new BasicToggleButtonUI());
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(Theme.width(Theme.Weight.BOLD.at(17, getText()), getText()) + 22, HEIGHT_PX - 6);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = Theme.smooth(g);
            int w = getWidth();
            int h = getHeight();
            if (isSelected()) {
                g2.clip(new Rectangle2D.Double(0, 0, w, h));
                Theme.fill(g2, Theme.GROUND, 0, 0, w, h + 8, 8);
            }
            Font font = (isSelected() ? Theme.Weight.BOLD : Theme.Weight.SEMIBOLD).at(17, getText());
            g2.setFont(font);
            g2.setColor(isSelected() || getModel().isRollover() ? Theme.TEXT : Theme.QUIET);
            g2.drawString(getText(), (w - Theme.width(font, getText())) / 2f, Theme.baseline(font, 0, h));
            Theme.ring(g2, this, 0, 0, w, h - 2, 8);
            g2.dispose();
        }
    }
}
