package com.featurelink.takx.ui;

import javax.swing.JComponent;
import java.awt.Dimension;
import java.awt.Graphics;

/** The top bar of a page opened from another one: back, the page's name, and a layer's symbols. */
final class BackBar extends JComponent {

    final ActionButton back;
    private final TextBlock title;
    private final SymbolStrip symbols = new SymbolStrip();

    BackBar(String title, Runnable goBack) {
        back = ActionButton.icon(LineIcon.BACK, 26, "Back", goBack);
        this.title = TextBlock.line(Theme.Weight.BOLD, 18, Theme.TEXT, title);
        add(back);
        add(this.title);
        add(symbols);
    }

    SymbolStrip symbols() {
        return symbols;
    }

    void setTitle(String text) {
        title.setText(text);
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(FeatureLinkPanel.WIDTH_PX, TabBar.HEIGHT_PX);
    }

    @Override
    public void doLayout() {
        back.setBounds(4, 5, 44, 44);
        Dimension s = symbols.getPreferredSize();
        symbols.setBounds(getWidth() - Theme.EDGE - s.width, (getHeight() - s.height) / 2, s.width, s.height);
        int h = title.getPreferredSize().height;
        title.setBounds(52, (getHeight() - h) / 2, symbols.getX() - 52 - (s.width > 0 ? 10 : 0), h);
    }

    @Override
    protected void paintComponent(Graphics g) {
        g.setColor(Theme.BAR);
        g.fillRect(0, 0, getWidth(), getHeight());
    }
}
