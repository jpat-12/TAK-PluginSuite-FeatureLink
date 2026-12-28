package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkController;

import javax.swing.BorderFactory;
import javax.swing.JComponent;
import javax.swing.JPanel;
import java.awt.BorderLayout;

/** One page of the panel: a column that scrolls, and a back bar unless it is one of the tabs. */
abstract class Page extends JPanel {

    final FeatureLinkPanel panel;
    final FeatureLinkController controller;
    final Column body = new Column(0);
    private final BackBar bar;

    /** @param title the page's name for the back bar, or null for the pages behind the tabs */
    Page(FeatureLinkPanel panel, String title) {
        super(new BorderLayout());
        this.panel = panel;
        this.controller = panel.controller();
        this.bar = title == null ? null : new BackBar(title, panel::back);
        setOpaque(false);
        add(new Scroll(body, Theme.GROUND), BorderLayout.CENTER);
    }

    BackBar bar() {
        return bar;
    }

    /** Shows the controller's current state. Runs when the page opens and after every change. */
    void refresh() { }

    /** A group of content with the panel's margins. */
    static Column group(int gap, JComponent... parts) {
        Column c = new Column(gap);
        c.setBorder(BorderFactory.createEmptyBorder(16, Theme.EDGE, 16, Theme.EDGE));
        for (JComponent p : parts) c.add(p);
        return c;
    }
}
