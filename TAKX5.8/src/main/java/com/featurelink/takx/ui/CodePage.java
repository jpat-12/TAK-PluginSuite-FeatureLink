package com.featurelink.takx.ui;

import com.featurelink.takx.config.QrHelper;

import javax.accessibility.AccessibleContext;
import javax.swing.JComponent;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;

/** A QR code for someone else to scan. */
final class CodePage extends Page {

    CodePage(FeatureLinkPanel panel, String title, String payload, String hint, ActionButton... more)
            throws Exception {
        super(panel, title);
        Column content = group(14, TextBlock.quiet(hint), new Code(QrHelper.generateImage(payload, 640)));
        if (more.length > 0) content.add(new ButtonRow(48, more));
        body.add(content);
    }

    private static final class Code extends JComponent implements FitsWidth {

        private static final int LARGEST = 320;

        private final BufferedImage image;

        Code(BufferedImage image) {
            this.image = image;
            getAccessibleContext().setAccessibleName("QR code");
        }

        @Override
        public AccessibleContext getAccessibleContext() {
            if (accessibleContext == null) accessibleContext = new AccessibleJComponent() { };
            return accessibleContext;
        }

        @Override
        public int heightFor(int width) {
            return Math.min(LARGEST, width);
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(LARGEST, LARGEST);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = Theme.smooth(g);
            g2.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            int side = getHeight();
            g2.drawImage(image, (getWidth() - side) / 2, 0, side, side, null);
            g2.dispose();
        }
    }
}
