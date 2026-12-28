package com.featurelink.takx.ui;

import javax.accessibility.AccessibleContext;
import javax.accessibility.AccessibleRole;
import javax.swing.JComponent;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Plain text that wraps, or that stays on one line and ends in an ellipsis. Used in place of JLabel,
 * which would read a layer name starting with an html tag as HTML.
 */
final class TextBlock extends JComponent implements FitsWidth {

    private final Theme.Weight weight;
    private final float size;
    private final boolean wraps;
    private Color color;
    private String[] choices = {""};

    private TextBlock(Theme.Weight weight, float size, Color color, boolean wraps) {
        this.weight = weight;
        this.size = size;
        this.color = color;
        this.wraps = wraps;
    }

    static TextBlock wrapping(Theme.Weight weight, float size, Color color, String text) {
        TextBlock t = new TextBlock(weight, size, color, true);
        t.setText(text);
        return t;
    }

    static TextBlock line(Theme.Weight weight, float size, Color color, String text) {
        TextBlock t = new TextBlock(weight, size, color, false);
        t.setText(text);
        return t;
    }

    static TextBlock quiet(String text) {
        return wrapping(Theme.Weight.REGULAR, 16, Theme.QUIET, text);
    }

    static TextBlock heading(String text) {
        return wrapping(Theme.Weight.BOLD, 21, Theme.TEXT, text);
    }

    /** @param texts the full text first, then shorter ways to say it for a narrow panel */
    void setText(String... texts) {
        String[] clean = new String[texts.length];
        for (int i = 0; i < texts.length; i++) clean[i] = texts[i] == null ? "" : texts[i].replaceAll("\\p{Cntrl}+", " ");
        if (Arrays.equals(clean, choices)) return;
        String before = choices[0];
        choices = clean;
        getAccessibleContext().firePropertyChange(AccessibleContext.ACCESSIBLE_NAME_PROPERTY, before, choices[0]);
        if (wraps) revalidate();
        repaint();
    }

    String getText() {
        return choices[0];
    }

    void setColor(Color color) {
        this.color = color;
        repaint();
    }

    int textWidth() {
        return Theme.width(weight.at(size, choices[0]), choices[0]);
    }

    boolean isCut(int width) {
        return !wraps && textWidth() > width;
    }

    private int lineHeight() {
        return Math.round(size * (wraps ? 1.35f : 1.25f));
    }

    private Font fontFor(String text) {
        return weight.at(size, text);
    }

    List<String> lines(int width) {
        if (!wraps) {
            for (String choice : choices) {
                if (Theme.width(fontFor(choice), choice) <= width) return List.of(choice);
            }
            String last = choices[choices.length - 1];
            return List.of(Theme.fit(fontFor(last), last, width));
        }
        Font font = fontFor(choices[0]);
        List<String> lines = new ArrayList<>();
        StringBuilder line = new StringBuilder();
        for (String word : choices[0].trim().split("\\s+")) {
            String longer = line.isEmpty() ? word : line + " " + word;
            if (Theme.width(font, longer) <= width) {
                line = new StringBuilder(longer);
                continue;
            }
            if (!line.isEmpty()) lines.add(line.toString());
            line = new StringBuilder();
            // A word longer than the line, such as a URL, breaks anywhere.
            for (int i = 0; i < word.length(); ) {
                int next = i + Character.charCount(word.codePointAt(i));
                if (!line.isEmpty() && Theme.width(font, line + word.substring(i, next)) > width) {
                    lines.add(line.toString());
                    line = new StringBuilder();
                }
                line.append(word, i, next);
                i = next;
            }
        }
        lines.add(line.toString());
        return lines;
    }

    @Override
    public int heightFor(int width) {
        return lines(Math.max(1, width)).size() * lineHeight();
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(textWidth(), lineHeight());
    }

    @Override
    protected void paintComponent(Graphics g) {
        Graphics2D g2 = Theme.smooth(g);
        g2.setColor(color);
        int y = 0;
        for (String line : lines(getWidth())) {
            Font font = fontFor(line);
            g2.setFont(font);
            g2.drawString(line, 0, Theme.baseline(font, y, lineHeight()));
            y += lineHeight();
        }
        g2.dispose();
    }

    @Override
    public AccessibleContext getAccessibleContext() {
        if (accessibleContext == null) {
            accessibleContext = new AccessibleJComponent() {
                @Override public AccessibleRole getAccessibleRole() { return AccessibleRole.LABEL; }
                @Override public String getAccessibleName() { return choices[0]; }
            };
        }
        return accessibleContext;
    }
}
