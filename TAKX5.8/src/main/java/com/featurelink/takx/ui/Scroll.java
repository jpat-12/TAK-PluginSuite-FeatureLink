package com.featurelink.takx.ui;

import javax.swing.BorderFactory;
import javax.swing.JButton;
import javax.swing.JComponent;
import javax.swing.JScrollBar;
import javax.swing.JScrollPane;
import javax.swing.plaf.basic.BasicScrollBarUI;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.Rectangle;
import java.awt.event.ComponentAdapter;
import java.awt.event.ComponentEvent;

/** A scroll pane with a thin bar in the panel's colors. */
final class Scroll extends JScrollPane {

    Scroll(JComponent content, Color ground) {
        super(content, VERTICAL_SCROLLBAR_AS_NEEDED, HORIZONTAL_SCROLLBAR_NEVER);
        setBorder(BorderFactory.createEmptyBorder());
        setOpaque(false);
        getViewport().setBackground(ground);
        // Text wraps differently at another width, so the content's height has to be worked out again.
        getViewport().addComponentListener(new ComponentAdapter() {
            @Override
            public void componentResized(ComponentEvent e) {
                content.revalidate();
            }
        });
    }

    @Override
    public JScrollBar createVerticalScrollBar() {
        return new Bar();
    }

    private static final class Bar extends JScrollBar {

        @Override
        public void updateUI() {
            setUI(new Thin());
            setOpaque(false);
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(10, super.getPreferredSize().height);
        }
    }

    private static final class Thin extends BasicScrollBarUI {

        @Override
        protected JButton createDecreaseButton(int orientation) {
            return none();
        }

        @Override
        protected JButton createIncreaseButton(int orientation) {
            return none();
        }

        private static JButton none() {
            JButton b = new JButton();
            b.setPreferredSize(new Dimension(0, 0));
            b.setFocusable(false);
            return b;
        }

        @Override
        protected void paintTrack(Graphics g, JComponent c, Rectangle r) {
            // The page's own ground shows through.
        }

        @Override
        protected void paintThumb(Graphics g, JComponent c, Rectangle r) {
            Graphics2D g2 = Theme.smooth(g);
            Theme.fill(g2, Theme.BORDER, r.x + 2, r.y + 2, r.width - 4, r.height - 4, 3);
            g2.dispose();
        }
    }
}
