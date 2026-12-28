package com.featurelink.takx.ui;

import javax.swing.BorderFactory;
import javax.swing.JPanel;
import javax.swing.JTextArea;
import javax.swing.JTextField;
import javax.swing.SwingUtilities;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;
import javax.swing.plaf.basic.BasicTextAreaUI;
import javax.swing.plaf.basic.BasicTextFieldUI;
import javax.swing.text.JTextComponent;
import java.awt.BasicStroke;
import java.awt.BorderLayout;
import java.awt.Component;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.KeyboardFocusManager;
import java.awt.event.FocusEvent;
import java.awt.event.FocusListener;
import java.awt.geom.RoundRectangle2D;

/** Text inputs: the label above, the input under it. */
final class Field extends Column {

    final JTextComponent input;

    private Field(String label, JTextComponent input, Component shown) {
        super(6);
        this.input = input;
        input.getAccessibleContext().setAccessibleName(label);
        input.setForeground(Theme.TEXT);
        input.setCaretColor(Theme.TEXT);
        input.setSelectionColor(Theme.ACCENT);
        input.setSelectedTextColor(Theme.ON_ACCENT);
        input.setFont(Theme.Weight.REGULAR.at(16, ""));
        input.getDocument().addDocumentListener(new DocumentListener() {
            @Override public void insertUpdate(DocumentEvent e) { fontForText(); }
            @Override public void removeUpdate(DocumentEvent e) { fontForText(); }
            @Override public void changedUpdate(DocumentEvent e) { }
        });
        add(TextBlock.wrapping(Theme.Weight.SEMIBOLD, 16, Theme.TEXT, label));
        add(shown);
    }

    static Field line(String label, String value) {
        Line line = new Line();
        Field f = new Field(label, line, line);
        line.setText(value);
        line.setCaretPosition(0);
        return f;
    }

    static Field area(String label, int height) {
        JTextArea area = new JTextArea() {
            @Override
            public void updateUI() {
                setUI(new BasicTextAreaUI());
            }
        };
        area.setLineWrap(true);
        area.setBackground(Theme.BAR);
        area.setBorder(BorderFactory.createEmptyBorder(6, 6, 6, 6));
        // Tab goes to the next control, as in the other inputs.
        area.setFocusTraversalKeys(KeyboardFocusManager.FORWARD_TRAVERSAL_KEYS, null);
        area.setFocusTraversalKeys(KeyboardFocusManager.BACKWARD_TRAVERSAL_KEYS, null);
        return new Field(label, area, new Box(area, height));
    }

    String text() {
        return input.getText().trim();
    }

    /** Overpass has no letters of other scripts. Later, because the text is locked while it changes. */
    private void fontForText() {
        SwingUtilities.invokeLater(() -> input.setFont(Theme.Weight.REGULAR.at(16, input.getText())));
    }

    private static void paintBox(Graphics2D g, Component c, boolean focused) {
        Theme.fill(g, Theme.BAR, 0, 0, c.getWidth(), c.getHeight(), 8);
        g.setColor(focused ? Theme.LINK : Theme.BORDER);
        g.setStroke(new BasicStroke(2));
        g.draw(new RoundRectangle2D.Double(1, 1, c.getWidth() - 2, c.getHeight() - 2, 14, 14));
    }

    private static void repaintOnFocus(JTextComponent input, Component box) {
        input.addFocusListener(new FocusListener() {
            @Override public void focusGained(FocusEvent e) { box.repaint(); }
            @Override public void focusLost(FocusEvent e) { box.repaint(); }
        });
    }

    private static final class Line extends JTextField {

        Line() {
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(4, 12, 2, 12));
            repaintOnFocus(this, this);
        }

        @Override
        public void updateUI() {
            setUI(new BasicTextFieldUI());
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(super.getPreferredSize().width, 46);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = Theme.smooth(g);
            paintBox(g2, this, isFocusOwner());
            super.paintComponent(g2);
            g2.dispose();
        }
    }

    /** The frame around a text area, which scrolls inside it. */
    private static final class Box extends JPanel {

        private final JTextArea area;
        private final int height;

        Box(JTextArea area, int height) {
            super(new BorderLayout());
            this.area = area;
            this.height = height;
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(6, 6, 6, 4));
            add(new Scroll(area, Theme.BAR));
            repaintOnFocus(area, this);
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(200, height);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = Theme.smooth(g);
            paintBox(g2, this, area.isFocusOwner());
            g2.dispose();
        }
    }
}
