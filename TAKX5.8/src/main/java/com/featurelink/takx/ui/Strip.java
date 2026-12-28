package com.featurelink.takx.ui;

import javax.swing.JComponent;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;

/** A line across the panel for a message, with one button beside it when there is something to do. */
final class Strip extends JComponent implements FitsWidth {

    /** Server messages can be any length; this much says what went wrong. */
    private static final int LONGEST = 400;
    private static final int PAD = 9;

    private final TextBlock text = TextBlock.wrapping(Theme.Weight.REGULAR, 15, Theme.QUIET, "");
    private final ActionButton button;
    private boolean alert;

    Strip(ActionButton button) {
        this.button = button;
        add(text);
        add(button);
        setVisible(false);
    }

    void show(String message, boolean alert, boolean withButton) {
        this.alert = alert;
        text.setText(message.length() > LONGEST ? message.substring(0, LONGEST) + "…" : message);
        text.setColor(alert ? Theme.TEXT : Theme.QUIET);
        button.setVisible(withButton);
        setVisible(!message.isBlank());
        revalidate();
        repaint();
    }

    String getText() {
        return text.getText();
    }

    private int left() {
        return alert ? Theme.EDGE + 30 : Theme.EDGE;
    }

    private int textWidth(int width) {
        return width - left() - (button.isVisible() ? button.getPreferredSize().width + 10 : Theme.EDGE);
    }

    @Override
    public int heightFor(int width) {
        int h = text.heightFor(textWidth(width)) + 2 * PAD;
        return button.isVisible() ? Math.max(h, 50) : h;
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(FeatureLinkPanel.WIDTH_PX, heightFor(FeatureLinkPanel.WIDTH_PX));
    }

    @Override
    public void doLayout() {
        int w = textWidth(getWidth());
        int h = text.heightFor(w);
        text.setBounds(left(), (getHeight() - h) / 2, w, h);
        Dimension b = button.getPreferredSize();
        button.setBounds(getWidth() - b.width - 6, (getHeight() - b.height) / 2, b.width, b.height);
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        g2.setColor(alert ? Theme.RAISED : Theme.BAR);
        g2.fillRect(0, 0, getWidth(), getHeight());
        if (alert) LineIcon.ALERT.paint(g2, Theme.EDGE, (getHeight() - 20) / 2.0, 20, Theme.DANGER);
        g2.dispose();
    }
}
