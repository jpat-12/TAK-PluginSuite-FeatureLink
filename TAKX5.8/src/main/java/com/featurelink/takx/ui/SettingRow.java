package com.featurelink.takx.ui;

import javax.swing.JComponent;
import java.awt.Dimension;
import java.awt.Graphics;

/**
 * What something is on the left, the control for it on the right. In a panel too narrow for both, the
 * control goes under the text.
 */
final class SettingRow extends JComponent implements FitsWidth {

    private static final int GAP = 12;
    private static final int PAD = 6;

    private final TextBlock title;
    private final TextBlock note;
    private final JComponent control;
    private final boolean line;

    SettingRow(String title, String note, JComponent control) {
        this(TextBlock.wrapping(Theme.Weight.SEMIBOLD, 17, Theme.TEXT, title), note, control, true);
    }

    SettingRow(TextBlock title, String note, JComponent control, boolean line) {
        this.title = title;
        this.note = note == null ? null : TextBlock.wrapping(Theme.Weight.REGULAR, 16, Theme.QUIET, note);
        this.control = control;
        this.line = line;
        add(title);
        if (note != null) add(this.note);
        add(control);
    }

    TextBlock note() {
        return note;
    }

    private boolean stacked(int width) {
        int room = width - 2 * Theme.EDGE - GAP - control.getPreferredSize().width;
        return !(control instanceof Switch) && room < (note == null ? title.textWidth() : 130);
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
        Dimension c = control.getPreferredSize();
        boolean stacked = stacked(width);
        int inner = width - 2 * Theme.EDGE;
        int textWidth = stacked ? inner : inner - GAP - c.width;
        int titleHeight = title.heightFor(textWidth);
        int noteHeight = note == null ? 0 : note.heightFor(textWidth);
        int text = titleHeight + noteHeight;
        int height = stacked ? PAD + 4 + text + 6 + c.height + PAD + 4 : Math.max(c.height, text) + 2 * PAD;
        if (apply) {
            int y = stacked ? PAD + 4 : (height - text) / 2;
            title.setBounds(Theme.EDGE, y, textWidth, titleHeight);
            if (note != null) note.setBounds(Theme.EDGE, y + titleHeight, textWidth, noteHeight);
            if (stacked) control.setBounds(Theme.EDGE, y + text + 6, inner, c.height);
            else control.setBounds(width - Theme.EDGE - c.width, (height - c.height) / 2, c.width, c.height);
        }
        return height;
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(FeatureLinkPanel.WIDTH_PX, heightFor(FeatureLinkPanel.WIDTH_PX));
    }

    @Override
    protected void paintComponent(Graphics g) {
        if (!line) return;
        g.setColor(Theme.LINE);
        g.fillRect(0, 0, getWidth(), 1);
    }
}
